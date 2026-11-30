//! The loopback HTTP server for the SOLIDWORKS add-in bridge.
//!
//! Binds to `127.0.0.1` on an OS-assigned port and answers a tiny JSON API the
//! Helios SOLIDWORKS add-in calls (check-in/out, get-latest, versions, lock
//! status). The add-in discovers the port + auth token from the discovery file
//! written by `super::write_discovery_file`.
//!
//! Phase 2, commit 1: this is the skeleton — a guarded `/health` endpoint plus
//! the request guard. The real endpoints land in later commits; until then they
//! return 501 so the surface is visible and curl-testable.
//!
//! ## Why this is safe to expose on localhost
//! `127.0.0.1` is not reachable off-box, but other *local* processes (and, via a
//! malicious web page, the user's browser) can still reach it. Three guards keep
//! this from becoming a way to drive someone's vault:
//!   1. **Bearer token** — every request must carry `Authorization: Bearer
//!      <token>`, where `<token>` is a per-launch random secret only readable
//!      from the discovery file (which lives under the user's profile).
//!   2. **No `Origin`** — our native add-in never sends an `Origin` header; a
//!      browser always does on cross-origin requests. We reject any request that
//!      carries one, which shuts the door on web-page-driven CSRF.
//!   3. **Loopback bind** — we only ever bind `127.0.0.1`, never `0.0.0.0`.

use std::sync::Arc;

use axum::{
    extract::{Query, Request, State},
    http::{header, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use serde::Deserialize;
use serde_json::json;

use super::{supabase, BridgeState};

/// Build the router for the bridge API. Split out so it can be unit-tested
/// without binding a socket.
pub fn router(state: Arc<BridgeState>) -> Router {
    Router::new()
        .route("/health", get(health))
        // Metadata ops — served natively from the snapshot + Supabase REST, so
        // they answer even while Helios is minimized in the tray.
        .route("/status", get(status))
        .route("/status-batch", post(status_batch))
        .route("/sw-docs", post(sw_docs))
        .route("/files", get(files))
        .route("/versions", get(versions))
        .route("/checkout", post(checkout))
        .route("/cancel-checkout", post(cancel_checkout))
        .route("/add", post(add_to_vault))
        // Blob ops — forwarded to the running UI, which has the tested
        // gzip/sha256/atomic-write code (see the `bridge://op` handler).
        .route("/checkin", post(checkin))
        .route("/get-latest", post(get_latest))
        .layer(middleware::from_fn_with_state(state.clone(), guard))
        .with_state(state)
}

/// Request guard: reject anything that isn't an authenticated, non-browser
/// caller. Runs before every route (see the security note at the top).
async fn guard(State(state): State<Arc<BridgeState>>, req: Request, next: Next) -> Response {
    // A browser always attaches Origin on cross-origin requests; our native
    // add-in never does. Refuse outright so a web page can't drive the vault.
    if req.headers().contains_key(header::ORIGIN) {
        return (StatusCode::FORBIDDEN, "origin not allowed").into_response();
    }

    let presented = req
        .headers()
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|h| h.strip_prefix("Bearer "));

    match presented {
        Some(tok) if tok == state.token => {
            // Record add-in liveness. On a fresh connection (first request, or
            // after the add-in had gone idle) ask the UI to push a snapshot now,
            // so the add-in doesn't see stale/empty data while it waits for the
            // next periodic refresh.
            if state.touch_activity() {
                let _ = state.emit("bridge://addin-connected", &json!({}));
            }
            next.run(req).await
        }
        _ => (StatusCode::UNAUTHORIZED, "bad or missing bearer token").into_response(),
    }
}

/// Liveness + readiness probe. The add-in polls this to know the bridge is up
/// and whether Helios has a signed-in session / configured vault yet.
async fn health(State(state): State<Arc<BridgeState>>) -> impl IntoResponse {
    let inner = state.read();
    // Signed-in identity so the add-in can show "Connected · <name>".
    let user = inner.session.as_ref().map(|s| {
        json!({ "displayName": s.display_name, "email": s.email, "userId": s.user_id })
    });
    Json(json!({
        "ok": true,
        "service": "helios-vault-bridge",
        "hasSession": inner.session.is_some(),
        "user": user,
        "vaultRoot": inner.snapshot.vault_root,
        "files": inner.snapshot.files.len(),
    }))
}

/// A `?path=<local file path>` query, shared by the path-addressed endpoints.
#[derive(Deserialize)]
struct PathQuery {
    path: String,
}

/// `POST` bodies that address a file by its local path.
#[derive(Deserialize)]
struct PathBody {
    path: String,
}

/// `GET /status?path=` — what does Helios know about this local file? The
/// tracked/lock/vault facts come straight from the pushed snapshot (instant, no
/// network). The latest version/sha is looked up on demand from `latest_version_id`
/// (kept out of the snapshot to stay lean at tens of thousands of files); if
/// there's no session or the lookup fails it's simply omitted. `tracked:false`
/// means the path isn't a known vault file.
async fn status(State(state): State<Arc<BridgeState>>, Query(q): Query<PathQuery>) -> Response {
    let Some(f) = state.file_by_path(&q.path) else {
        return Json(json!({ "tracked": false, "path": q.path })).into_response();
    };

    // Resolve the latest version lazily (best-effort). Map the raw PostgREST
    // columns to the camelCase shape the add-in expects.
    let latest = match (&f.latest_version_id, state.session()) {
        (Some(vid), Some(session)) => {
            match supabase::get_version_by_id(&state.http, &session, vid).await {
                Ok(v) if v.is_object() => Some(json!({
                    "versionNum": v.get("version_num"),
                    "sha256": v.get("sha256"),
                    "revision": v.get("revision"),
                })),
                _ => None,
            }
        }
        _ => None,
    };

    let checked_out = f.lock.is_some();
    let checked_out_by_me = f.lock.as_ref().map(|l| l.by_me).unwrap_or(false);
    Json(json!({
        "tracked": true,
        "path": q.path,
        "fileId": f.file_id,
        "name": f.name,
        "vault": f.vault_name,
        "latest": latest,
        "checkedOut": checked_out,
        "checkedOutByMe": checked_out_by_me,
        "lock": f.lock,
    }))
    .into_response()
}

/// `GET /versions?path=` — full version history for the file at this path.
async fn versions(State(state): State<Arc<BridgeState>>, Query(q): Query<PathQuery>) -> Response {
    let Some(file) = state.file_by_path(&q.path) else {
        return not_tracked(&q.path);
    };
    let Some(session) = state.session() else {
        return no_session();
    };
    match supabase::get_versions(&state.http, &session, &file.file_id).await {
        Ok(rows) => Json(json!({ "fileId": file.file_id, "versions": rows })).into_response(),
        Err(e) => supa_error(e),
    }
}

/// `POST /checkout {path}` — acquire the lock for this file (check it out).
async fn checkout(State(state): State<Arc<BridgeState>>, Json(body): Json<PathBody>) -> Response {
    let Some(file) = state.file_by_path(&body.path) else {
        return not_tracked(&body.path);
    };
    let Some(session) = state.session() else {
        return no_session();
    };
    match supabase::acquire_lock(&state.http, &session, &file.file_id).await {
        Ok(lock) => {
            // Reflect the new lock immediately so the add-in's follow-up /status
            // shows "checked out by you" without waiting for the frontend's poll.
            state.mark_locked_by_me(&file.file_id);
            state.write_shell_state(); // refresh Explorer overlays/columns
            // Make the local working copy writable — checking out is exactly when
            // the user gains the right to edit (mirrors the in-app checkout, which
            // calls set_path_readonly(dest, false)). Best-effort: the DB lock is
            // the real guarantee, so a read-only-bit failure shouldn't fail the
            // checkout.
            if let Err(e) = crate::commands::set_readonly::set_path_readonly(body.path.clone(), false) {
                eprintln!("bridge: clear read-only on checkout failed: {e}");
            }
            // Also flip an already-open SOLIDWORKS doc writable — works without
            // the in-process add-in (handles disabled/broken/uninstalled add-ins).
            if let Some(app) = state.app_handle() {
                crate::commands::set_readonly::flip_sw_readonly(app, &body.path, false);
            }
            Json(json!({ "ok": true, "fileId": file.file_id, "lock": lock })).into_response()
        }
        Err(e) => supa_error(e),
    }
}

/// `POST /cancel-checkout {path}` — release the caller's lock WITHOUT checking
/// in (no new version): the undo of a check-out. Mirrors the in-app
/// useReleaseLock, then re-protects the local copy (read-only again) like a
/// check-in, since the file is no longer checked out.
async fn cancel_checkout(State(state): State<Arc<BridgeState>>, Json(body): Json<PathBody>) -> Response {
    let Some(file) = state.file_by_path(&body.path) else {
        return not_tracked(&body.path);
    };
    let Some(session) = state.session() else {
        return no_session();
    };
    match supabase::cancel_checkout(&state.http, &session, &file.file_id).await {
        Ok(_) => {
            // Reflect the released lock immediately so a follow-up /status shows
            // "available" without waiting for the frontend's poll.
            state.clear_lock(&file.file_id);
            state.write_shell_state(); // refresh Explorer overlays/columns
            // Undo check-out DISCARDS local edits and restores the vaulted
            // version (spec 2026-05-30 §4: release -> re-download latest ->
            // read-only) — not just release the lock. Forward a getLatest
            // download for the file's latest version before re-protecting.
            //
            // The read-only bit is NOT cosmetic here: this codebase treats it as
            // the "clean synced copy" marker (see `get_latest`'s dirty-copy
            // guard). Setting it on a file whose restore never landed is a lie —
            // the user's modified bytes are still on disk, but now look clean, so
            // a later /get-latest overwrites them with no warning. So we only
            // re-protect when the restore actually succeeded; otherwise the file
            // stays WRITABLE (still looks dirty, still protected by the guard)
            // and we answer non-ok so the add-in can tell the user.
            let restored = restore_latest(&state, &session, &file, &body.path).await;
            if let Err(reason) = restored {
                eprintln!("bridge: cancel-checkout restore failed, leaving local copy writable: {reason}");
                return (
                    StatusCode::BAD_GATEWAY,
                    Json(json!({
                        "ok": false,
                        "fileId": file.file_id,
                        "error": format!(
                            "the check-out was cancelled, but the vaulted copy could not be restored ({reason}). Your local edits are still on disk and the file was left writable — run Get Latest when you're ready to discard them."
                        ),
                        "code": "restore_failed",
                    })),
                )
                    .into_response();
            }
            // Re-protect the local copy: with the lock gone it must be read-only
            // again so nobody edits without checking out (mirrors check-in).
            // Best-effort — the DB lock release is the real change.
            if let Err(e) = crate::commands::set_readonly::set_path_readonly(body.path.clone(), true) {
                eprintln!("bridge: restore read-only on cancel-checkout failed: {e}");
            }
            if let Some(app) = state.app_handle() {
                crate::commands::set_readonly::flip_sw_readonly(app, &body.path, true);
            }
            Json(json!({ "ok": true, "fileId": file.file_id })).into_response()
        }
        Err(e) => supa_error(e),
    }
}

/// Re-download the file's latest vaulted version over the local working copy,
/// as the "discard my edits" half of an undo-checkout. Returns `Err(reason)` if
/// the restore did NOT land, so the caller can leave the file writable rather
/// than stamping the clean-copy (read-only) marker on unrestored bytes.
async fn restore_latest(
    state: &Arc<BridgeState>,
    session: &super::Session,
    file: &super::SnapshotFile,
    path: &str,
) -> Result<(), String> {
    let Some(vid) = file.latest_version_id.clone() else {
        return Err("the file has no vaulted version to restore".into());
    };
    let v = supabase::get_version_by_id(&state.http, session, &vid)
        .await
        .map_err(|e| e.message)?;
    let Some(sha) = v.get("sha256").and_then(|s| s.as_str()) else {
        return Err("could not resolve the latest version's checksum".into());
    };
    let payload = json!({ "op": "getLatest", "sha": sha, "destPath": path });
    let reply = forward(state, payload).await.map_err(|(_, msg)| msg)?;
    if op_ok(&reply) {
        Ok(())
    } else {
        Err(reply
            .get("error")
            .and_then(|e| e.as_str())
            .unwrap_or("the download did not complete")
            .to_string())
    }
}

/// `GET /files` — the full vault snapshot as a flat list (path + name + vault +
/// lock state), so the SOLIDWORKS add-in can build a check-in/out file tree
/// over every vault the user can see, not just the active document. Snapshot-
/// only (no per-file version lookup) so it stays fast at tens of thousands of
/// files; the add-in resolves a version on demand via `/versions` when needed.
async fn files(State(state): State<Arc<BridgeState>>) -> Response {
    let inner = state.read();
    let items: Vec<serde_json::Value> = inner
        .snapshot
        .files
        .iter()
        .map(|f| {
            json!({
                "path": f.local_path,
                "name": f.name,
                "vault": f.vault_name,
                "fileId": f.file_id,
                "checkedOut": f.lock.is_some(),
                "checkedOutByMe": f.lock.as_ref().map(|l| l.by_me).unwrap_or(false),
            })
        })
        .collect();
    Json(json!({ "vaultRoot": inner.snapshot.vault_root, "files": items })).into_response()
}

/// `POST /status-batch {paths:[…]}` — resolve many paths at once, snapshot-only
/// (no per-file version lookup) so it stays fast for a big assembly's component
/// tree. Each item mirrors `/status` minus `latest`.
async fn status_batch(State(state): State<Arc<BridgeState>>, Json(body): Json<BatchBody>) -> Response {
    let items: Vec<serde_json::Value> = body
        .paths
        .iter()
        .map(|p| match state.file_by_path(p) {
            None => json!({ "path": p, "tracked": false }),
            Some(f) => json!({
                "path": p,
                "tracked": true,
                "fileId": f.file_id,
                "name": f.name,
                "vault": f.vault_name,
                "checkedOut": f.lock.is_some(),
                "checkedOutByMe": f.lock.as_ref().map(|l| l.by_me).unwrap_or(false),
                "lock": f.lock,
            }),
        })
        .collect();
    Json(json!({ "items": items })).into_response()
}

/// `POST /sw-docs {docs:[…]}` - what SOLIDWORKS holds in memory with unsaved
/// changes, including assemblies it loaded behind the open part. Kept for the UI
/// (see `bridge_sw_docs`) and announced. Replies with those that are vault files
/// the user has NOT checked out, so the task pane can say so too.
async fn sw_docs(State(state): State<Arc<BridgeState>>, Json(body): Json<super::SwDocsBody>) -> Response {
    let docs = super::clean_sw_docs(body.docs);
    let items: Vec<serde_json::Value> = docs
        .iter()
        .filter(|d| d.dirty)
        .filter_map(|d| state.file_by_path(&d.path))
        .filter(|f| !f.lock.as_ref().map(|l| l.by_me).unwrap_or(false))
        .map(|f| json!({ "name": f.name, "path": f.local_path, "checkedOut": f.lock.is_some() }))
        .collect();
    if state.set_sw_docs(docs) {
        let _ = state.emit("bridge://sw-docs", &json!({}));
    }
    Json(json!({ "items": items })).into_response()
}

/// `POST /add {path}` — add an untracked file to its vault (folder hierarchy +
/// upload v1 + lock), forwarded to the UI's useAddLocalFile. The UI resolves
/// which vault the path belongs to from the shared root + vault names.
async fn add_to_vault(State(state): State<Arc<BridgeState>>, Json(body): Json<PathBody>) -> Response {
    if state.session().is_none() {
        return no_session();
    }
    if state.file_by_path(&body.path).is_some() {
        return (StatusCode::CONFLICT, Json(json!({ "error": "already in the vault" }))).into_response();
    }
    let payload = json!({ "op": "add", "path": body.path });
    match forward(&state, payload).await {
        Ok(v) if op_ok(&v) => Json(json!({ "ok": true, "result": v })).into_response(),
        Ok(v) => op_failed(&v, "add to vault failed"),
        Err((code, msg)) => (code, Json(json!({ "error": msg }))).into_response(),
    }
}

/// `POST` body for batch status.
#[derive(Deserialize)]
struct BatchBody {
    paths: Vec<String>,
}

/// `POST /checkin {path, comment?}` — check the file in. Blob work (read, gzip,
/// sha256, upload, RPC) runs in the UI via the existing useCheckIn code; we just
/// forward and wait.
async fn checkin(State(state): State<Arc<BridgeState>>, Json(body): Json<CheckinBody>) -> Response {
    let Some(file) = state.file_by_path(&body.path) else {
        return not_tracked(&body.path);
    };
    if state.session().is_none() {
        return no_session();
    }
    // Refuse a check-in for a file the caller doesn't hold: the UI would upload a
    // new blob and pdm_check_in would then reject it on the lock mismatch, leaving
    // an orphaned storage object and a confusing 502. Fail fast with a clear 409.
    if !file.lock.as_ref().map(|l| l.by_me).unwrap_or(false) {
        return (
            StatusCode::CONFLICT,
            Json(json!({ "error": "file is not checked out by you", "code": "not_checked_out" })),
        )
            .into_response();
    }
    let payload = json!({
        "op": "checkin",
        "fileId": file.file_id,
        "path": body.path,
        "comment": body.comment,
    });
    match forward(&state, payload).await {
        Ok(v) if op_ok(&v) => {
            state.clear_lock(&file.file_id); // check-in releases the lock
            state.write_shell_state(); // refresh Explorer overlays/columns
            // Point the file at its new latest version so /status is fresh.
            if let Some(vid) = v.get("versionId").and_then(|s| s.as_str()) {
                state.set_latest_version_id(&file.file_id, vid);
            }
            // Re-protect the local copy: with the lock released it must be
            // read-only again so nobody edits without checking out (mirrors the
            // in-app check-in). Best-effort.
            if let Err(e) = crate::commands::set_readonly::set_path_readonly(body.path.clone(), true) {
                eprintln!("bridge: restore read-only on checkin failed: {e}");
            }
            if let Some(app) = state.app_handle() {
                crate::commands::set_readonly::flip_sw_readonly(app, &body.path, true);
            }
            Json(json!({ "ok": true, "fileId": file.file_id, "result": v })).into_response()
        }
        Ok(v) => op_failed(&v, "check-in failed"),
        Err((code, msg)) => (code, Json(json!({ "error": msg }))).into_response(),
    }
}

/// `POST /get-latest {path}` — overwrite the local file with the latest version.
/// Resolves the latest sha, then forwards the download to the UI's
/// useDownloadVersion (gunzip + verify + atomic write).
async fn get_latest(State(state): State<Arc<BridgeState>>, Json(body): Json<PathBody>) -> Response {
    let Some(file) = state.file_by_path(&body.path) else {
        return not_tracked(&body.path);
    };
    // A WRITABLE local copy means "checked out / possibly unsaved edits" (the
    // read-only bit is the vault-wide clean-copy marker — reconciliation only
    // ever sets a SYNCED file read-only). Overwriting it would destroy those
    // edits with no recoverable copy, so refuse with a structured error the
    // add-in can show. A missing file or a clean read-only copy is safe to
    // (re)materialize.
    //
    // This MUST be a `match`, not `if let Ok(..)`. A stat can fail for reasons
    // that have nothing to do with the file being absent: a sharing violation
    // (the doc is open in SOLIDWORKS on a UNC vault share), an ACL denial, a
    // path over MAX_PATH. With `if let Ok`, every one of those skipped the
    // guard entirely and we happily clobbered a writable checked-out working
    // copy — destroying unsaved edits with no recoverable copy. Standing repo
    // rule: never act on an unverifiable absence. Only a definitive NotFound
    // means "safe to materialize"; anything else is unknown and we refuse.
    match std::fs::metadata(&body.path) {
        Ok(meta) if !meta.permissions().readonly() => {
            return (
                StatusCode::CONFLICT,
                Json(json!({
                    "error": "local file is writable (checked out or has unsaved changes) — check it in or undo the checkout before getting latest",
                    "code": "dirty_local_copy",
                })),
            )
                .into_response();
        }
        // Clean, read-only, synced copy — safe to overwrite.
        Ok(_) => {}
        // Definitively absent — nothing to destroy, materialize it.
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => {
            return (
                StatusCode::CONFLICT,
                Json(json!({
                    "error": format!(
                        "cannot determine the state of the local file (it may be open in SOLIDWORKS or unreadable), so it will not be overwritten: {e}"
                    ),
                    "code": "local_state_unknown",
                })),
            )
                .into_response();
        }
    }
    let Some(session) = state.session() else {
        return no_session();
    };
    let Some(vid) = file.latest_version_id.clone() else {
        return (StatusCode::CONFLICT, Json(json!({ "error": "file has no version yet" }))).into_response();
    };
    let sha = match supabase::get_version_by_id(&state.http, &session, &vid).await {
        Ok(v) => v.get("sha256").and_then(|s| s.as_str()).map(str::to_string),
        Err(e) => return supa_error(e),
    };
    let Some(sha) = sha else {
        return (StatusCode::BAD_GATEWAY, Json(json!({ "error": "could not resolve latest version" }))).into_response();
    };
    let payload = json!({ "op": "getLatest", "sha": sha, "destPath": body.path });
    match forward(&state, payload).await {
        Ok(v) if op_ok(&v) => Json(json!({ "ok": true, "result": v })).into_response(),
        Ok(v) => op_failed(&v, "get-latest failed"),
        Err((code, msg)) => (code, Json(json!({ "error": msg }))).into_response(),
    }
}

/// `POST` body for check-in (path + optional comment).
#[derive(Deserialize)]
struct CheckinBody {
    path: String,
    #[serde(default)]
    comment: Option<String>,
}

/// Forward a blob op to the UI and await its reply (the UI runs the actual
/// upload/download). Times out so a hung/closed UI doesn't wedge the request.
async fn forward(
    state: &Arc<BridgeState>,
    mut payload: serde_json::Value,
) -> Result<serde_json::Value, (StatusCode, String)> {
    let (id, rx) = state.register_pending();
    payload["id"] = json!(id);
    if let Err(e) = state.emit("bridge://op", &payload) {
        state.drop_pending(&id);
        return Err((StatusCode::SERVICE_UNAVAILABLE, e));
    }
    match tokio::time::timeout(std::time::Duration::from_secs(180), rx).await {
        Ok(Ok(v)) => Ok(v),
        Ok(Err(_)) => Err((StatusCode::BAD_GATEWAY, "Helios UI dropped the request".into())),
        Err(_) => {
            state.drop_pending(&id);
            Err((StatusCode::GATEWAY_TIMEOUT, "timed out waiting for Helios".into()))
        }
    }
}

fn op_ok(v: &serde_json::Value) -> bool {
    v.get("ok").and_then(|b| b.as_bool()).unwrap_or(false)
}

fn op_failed(v: &serde_json::Value, fallback: &str) -> Response {
    let msg = v.get("error").and_then(|e| e.as_str()).unwrap_or(fallback).to_string();
    (StatusCode::BAD_GATEWAY, Json(json!({ "error": msg }))).into_response()
}

// --- shared error responses ------------------------------------------------

fn not_tracked(path: &str) -> Response {
    (
        StatusCode::NOT_FOUND,
        Json(json!({ "error": "not a tracked vault file", "path": path, "tracked": false })),
    )
        .into_response()
}

fn no_session() -> Response {
    (
        StatusCode::CONFLICT,
        Json(json!({ "error": "Helios has no signed-in session; open Helios and sign in" })),
    )
        .into_response()
}

/// Relay a Supabase failure to the add-in, preserving the upstream status when
/// it's a sane HTTP code (else 502).
fn supa_error(e: supabase::SupaError) -> Response {
    let code = StatusCode::from_u16(e.status).unwrap_or(StatusCode::BAD_GATEWAY);
    (code, Json(json!({ "error": e.message }))).into_response()
}
