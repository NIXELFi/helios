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

use std::future::Future;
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
/// network). The newest version is asked of the server by file id and kept for a
/// minute (`VersionCache`); if there's no session or the lookup fails it's
/// simply omitted. `tracked:false` means the path isn't a known vault file.
async fn status(State(state): State<Arc<BridgeState>>, Query(q): Query<PathQuery>) -> Response {
    let Some(f) = state.file_by_path(&q.path) else {
        return Json(json!({ "tracked": false, "path": q.path })).into_response();
    };

    let row = match (state.cached_version(&f.file_id), state.session()) {
        (Some(row), _) => Some(row),
        (None, Some(session)) => {
            match supabase::get_newest_version(&state.http, &session, &f.file_id).await {
                Ok(row) => {
                    state.remember_version(&f.file_id, row.clone());
                    Some(row)
                }
                Err(_) => None,
            }
        }
        (None, None) => None,
    };
    // Map the raw PostgREST columns to the camelCase shape the add-in expects.
    let latest = row.filter(|v| v.is_object()).map(|v| {
        json!({
            "versionNum": v.get("version_num"),
            "sha256": v.get("sha256"),
            "revision": v.get("revision"),
        })
    });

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

/// Set the copy's read-only mark and have the UI bring an open SOLIDWORKS session
/// along (`bridge://sw-flip`, see BridgeOpHandler). `marked` false: the disk did
/// not take it, which the user has to hear about. `reload`: newer bytes were just
/// put on disk, so SOLIDWORKS loads them instead of unlocking what it holds.
fn mark_and_flip(state: &Arc<BridgeState>, path: &str, readonly: bool, reason: &str, reload: bool) {
    let marked = match crate::commands::set_readonly::set_path_readonly(path.to_string(), readonly) {
        Ok(()) => true,
        Err(e) => {
            eprintln!("bridge: read-only={readonly} failed: {e}");
            false
        }
    };
    let _ = state.emit(
        "bridge://sw-flip",
        &json!({ "path": path, "readonly": readonly, "marked": marked, "reason": reason, "reload": reload }),
    );
}

/// Run `work` to its end even when the caller hangs up. axum drops a handler
/// when its client disconnects, and the add-in stops waiting after 15 s: a
/// longer check-in still went through in the UI, but what follows it here (the
/// lock, the version, the read-only mark) was skipped.
async fn to_the_end<T, F>(work: F) -> Option<T>
where
    T: Send + 'static,
    F: Future<Output = T> + Send + 'static,
{
    tokio::spawn(work).await.ok()
}

async fn finish<F>(work: F) -> Response
where
    F: Future<Output = Response> + Send + 'static,
{
    match to_the_end(work).await {
        Some(r) => r,
        None => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": "Helios could not finish the request" })))
            .into_response(),
    }
}

/// The newest version of a file, as the server has it now.
#[derive(Clone, Debug, PartialEq)]
struct Newest {
    id: String,
    num: i64,
    sha256: String,
}

fn newest_of(row: &serde_json::Value) -> Option<Newest> {
    Some(Newest {
        id: row.get("id")?.as_str()?.to_string(),
        num: row.get("version_num")?.as_i64()?,
        sha256: row.get("sha256")?.as_str()?.to_string(),
    })
}

/// Ask the server, never the pushed list or the cache: this decides what is
/// downloaded and what a check-in is compared with. None: no version yet.
async fn newest_version(
    state: &Arc<BridgeState>,
    session: &super::Session,
    file_id: &str,
) -> Result<Option<Newest>, supabase::SupaError> {
    let row = supabase::get_newest_version(&state.http, session, file_id).await?;
    state.remember_version(file_id, row.clone());
    Ok(newest_of(&row))
}

/// The copy on this computer, next to the newest version.
#[derive(Clone, Debug, PartialEq)]
enum LocalCopy {
    Missing,
    Newest,
    /// Other bytes. Read-only: an older copy nobody touched (the read-only mark
    /// is the clean-copy marker). Writable: it may hold work.
    Differs { readonly: bool },
    /// It is there and could not be read, so nothing is known about it.
    Unreadable(String),
}

async fn local_copy(path: &str, newest_sha: &str) -> LocalCopy {
    let readonly = match std::fs::metadata(path) {
        Ok(meta) => meta.permissions().readonly(),
        // Only a definite "not there" counts as absent (see `get_latest`).
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return LocalCopy::Missing,
        Err(e) => return LocalCopy::Unreadable(e.to_string()),
    };
    match crate::commands::scan_folder::file_sha256(path.to_string()).await {
        Ok(sha) if sha.eq_ignore_ascii_case(newest_sha) => LocalCopy::Newest,
        Ok(_) => LocalCopy::Differs { readonly },
        Err(e) => LocalCopy::Unreadable(e),
    }
}

fn modified(path: &str) -> Option<std::time::SystemTime> {
    std::fs::metadata(path).and_then(|m| m.modified()).ok()
}

/// What a check-out does about the copy before the lock is asked for.
#[derive(Debug, PartialEq)]
enum CheckoutStep {
    /// The copy is the newest version: lock it.
    Take,
    /// Not here, or an untouched older copy: get the newest first.
    Fetch,
    /// Writable and different: only if it was made from the newest version.
    ProveBase,
    /// An older copy that SOLIDWORKS has unsaved changes to. Fetching would
    /// leave those in memory on top of bytes they were not made from.
    RefuseUnsaved,
    RefuseUnreadable(String),
}

fn checkout_step(copy: &LocalCopy, unsaved_in_sw: bool) -> CheckoutStep {
    match copy {
        LocalCopy::Newest => CheckoutStep::Take,
        LocalCopy::Missing => CheckoutStep::Fetch,
        LocalCopy::Differs { readonly: true } if unsaved_in_sw => CheckoutStep::RefuseUnsaved,
        LocalCopy::Differs { readonly: true } => CheckoutStep::Fetch,
        LocalCopy::Differs { readonly: false } => CheckoutStep::ProveBase,
        LocalCopy::Unreadable(e) => CheckoutStep::RefuseUnreadable(e.clone()),
    }
}

/// What a cancel does about the copy before the lock is given back.
#[derive(Debug, PartialEq)]
enum CancelStep {
    /// Nothing of the person's is in it: give the lock back.
    Release,
    /// The copy is not here: put the vault version back first, as before.
    Fetch,
    /// It holds changes and the caller said to throw them away.
    Restore,
    /// It holds changes and nobody said so: keep everything, lock included.
    KeepChanges,
    RefuseUnreadable(String),
}

fn cancel_step(copy: &LocalCopy, discard: bool) -> CancelStep {
    match copy {
        LocalCopy::Newest | LocalCopy::Differs { readonly: true } => CancelStep::Release,
        LocalCopy::Missing => CancelStep::Fetch,
        LocalCopy::Differs { readonly: false } if discard => CancelStep::Restore,
        LocalCopy::Differs { readonly: false } => CancelStep::KeepChanges,
        LocalCopy::Unreadable(e) => CancelStep::RefuseUnreadable(e.clone()),
    }
}

/// Nothing was changed, and why. Also shown by Helios itself (`bridge://note`):
/// the task pane replaces its own error line with the status a moment later.
fn refuse(state: &Arc<BridgeState>, status: StatusCode, code: &str, message: String) -> Response {
    let _ = state.emit("bridge://note", &json!({ "message": message }));
    (status, Json(json!({ "ok": false, "error": message, "code": code }))).into_response()
}

fn busy(name: &str) -> Response {
    (
        StatusCode::CONFLICT,
        Json(json!({
            "error": format!("Helios is still working on {name}. Wait for it to finish, then look again."),
            "code": "busy",
        })),
    )
        .into_response()
}

fn not_checked_out() -> Response {
    (
        StatusCode::CONFLICT,
        Json(json!({ "error": "file is not checked out by you", "code": "not_checked_out" })),
    )
        .into_response()
}

/// Put the sha this copy was made from in the sync ledger (the UI keeps it): a
/// later check-in sends it as its base.
fn note_base(state: &Arc<BridgeState>, path: &str, sha: &str) {
    let _ = state.emit("bridge://ledger", &json!({ "path": path, "sha": sha }));
}

/// `POST /checkout {path}` — acquire the lock for this file (check it out).
/// The lock is native; a copy that is not the newest version first goes through
/// the UI (a download, or a look in the sync ledger), like the blob ops.
async fn checkout(State(state): State<Arc<BridgeState>>, Json(body): Json<PathBody>) -> Response {
    finish(checkout_work(state, body.path)).await
}

async fn checkout_work(state: Arc<BridgeState>, path: String) -> Response {
    let Some(file) = state.file_by_path(&path) else {
        return not_tracked(&path);
    };
    let Some(session) = state.session() else {
        return no_session();
    };
    if file.lock.as_ref().map(|l| l.by_me).unwrap_or(false) {
        return (
            StatusCode::CONFLICT,
            Json(json!({ "error": "file is already checked out by you", "code": "already_checked_out" })),
        )
            .into_response();
    }
    let Some(_busy) = state.claim(&file.file_id) else {
        return busy(&file.name);
    };
    let name = &file.name;

    // Bring the copy to the newest version BEFORE the lock, or refuse. The lock
    // alone left an older copy editable: its check-in then replaced a teammate's
    // newer version without a word. Before, so a refusal leaves no lock behind.
    let newest = match newest_version(&state, &session, &file.file_id).await {
        // The file list says it has a version and the server showed none: not
        // known, which is no ground for a check-out without the look below.
        Ok(None) if file.latest_version_id.is_some() => {
            return (
                StatusCode::BAD_GATEWAY,
                Json(json!({ "error": "could not read the newest version of this file; try again" })),
            )
                .into_response();
        }
        Ok(v) => v,
        Err(e) => return supa_error(e),
    };
    let mut fetched = false;
    let mut is_newest = false;
    if let Some(v) = &newest {
        let copy = local_copy(&path, &v.sha256).await;
        match checkout_step(&copy, state.unsaved_in_sw(&path)) {
            CheckoutStep::Take => is_newest = true,
            CheckoutStep::Fetch => {
                let payload = json!({ "op": "getLatest", "sha": v.sha256, "destPath": path });
                if let Err(reason) = run_op(&state, payload, "the download did not complete").await {
                    let message = if copy == LocalCopy::Missing {
                        format!("{name} is not on this computer and could not be fetched ({reason}). It was not checked out.")
                    } else {
                        format!(
                            "{name} on this computer is older than the vault's newest version (v{}), and the newest could not be put in its place ({reason}). It was not checked out. If it is open in SOLIDWORKS, close it, then check it out again.",
                            v.num
                        )
                    };
                    return refuse(&state, StatusCode::CONFLICT, "stale_copy", message);
                }
                fetched = true;
            }
            CheckoutStep::ProveBase => {
                // A look in a file, not a transfer: no answer soon is no proof.
                let ask = json!({ "op": "ledger", "path": path });
                let base = forward_within(&state, ask, std::time::Duration::from_secs(15)).await.ok();
                let base = base.as_ref().and_then(|r| r.get("sha")).and_then(|s| s.as_str());
                if !base.is_some_and(|b| b.eq_ignore_ascii_case(&v.sha256)) {
                    return refuse(
                        &state,
                        StatusCode::CONFLICT,
                        "local_changes",
                        format!(
                            "{name} on this computer has changes that are not in the vault, and Helios cannot tell that they were made from the newest version (v{}). It was not checked out. Check it out in the Helios window, which asks which copy to keep.",
                            v.num
                        ),
                    );
                }
            }
            CheckoutStep::RefuseUnsaved => {
                return refuse(
                    &state,
                    StatusCode::CONFLICT,
                    "stale_copy",
                    format!(
                        "{name} on this computer is older than the vault's newest version (v{}), and SOLIDWORKS has unsaved changes to it. It was not checked out. Save those changes as a copy if you need them, close {name}, then check it out again.",
                        v.num
                    ),
                );
            }
            CheckoutStep::RefuseUnreadable(e) => {
                return refuse(
                    &state,
                    StatusCode::CONFLICT,
                    "local_state_unknown",
                    format!("{name} on this computer could not be read ({e}), so Helios cannot tell whether it is the newest version. It was not checked out. Is it open in another program?"),
                );
            }
        }
    }
    // A fetched copy is writable until somebody marks it. Not checked out after
    // all: it is a clean copy again, and SOLIDWORKS may still hold the older one.
    let reprotect = || {
        if fetched {
            state.owe_reload(&path);
            if let Err(e) = crate::commands::set_readonly::set_path_readonly(path.clone(), true) {
                eprintln!("bridge: read-only=true failed: {e}");
            }
        }
    };

    match supabase::acquire_lock(&state.http, &session, &file.file_id).await {
        Ok(lock) => {
            // A check-in that landed between the look and the lock: the copy is
            // one version behind again. Nobody can check in past the lock now.
            if let (Some(was), Ok(Some(now))) = (&newest, newest_version(&state, &session, &file.file_id).await) {
                if now.id != was.id {
                    let rolled_back = supabase::cancel_checkout(&state.http, &session, &file.file_id).await.is_ok();
                    reprotect();
                    if !rolled_back {
                        state.mark_locked_by_me(&file.file_id);
                        state.write_shell_state();
                    }
                    let message = if rolled_back {
                        format!("A newer version of {name} (v{}) was checked in just now. It was not checked out. Check it out again.", now.num)
                    } else {
                        format!("A newer version of {name} (v{}) was checked in just now, and the check-out could not be taken back: it is still checked out to you. Cancel the check-out, then check it out again.", now.num)
                    };
                    return refuse(&state, StatusCode::CONFLICT, "stale_copy", message);
                }
            }
            // Reflect the new lock immediately so the add-in's follow-up /status
            // shows "checked out by you" without waiting for the frontend's poll.
            state.mark_locked_by_me(&file.file_id);
            state.write_shell_state(); // refresh Explorer overlays/columns
            // Make the local working copy writable — checking out is exactly when
            // the user gains the right to edit (mirrors the in-app checkout, which
            // calls set_path_readonly(dest, false)). Best-effort: the DB lock is
            // the real guarantee, so a read-only-bit failure shouldn't fail the
            // checkout.
            // The UI flips an already-open SOLIDWORKS doc as well, in its one
            // checked queue, and says so when either did not work.
            let reload = state.take_reload(&path) || fetched;
            mark_and_flip(&state, &path, false, "checkin", reload);
            // The copy is the newest version (a fetch records that itself).
            if let (Some(v), true) = (&newest, is_newest) {
                note_base(&state, &path, &v.sha256);
            }
            // `fetched`: for an add-in that reloads the document itself.
            Json(json!({ "ok": true, "fileId": file.file_id, "lock": lock, "fetched": fetched })).into_response()
        }
        Err(e) => {
            reprotect();
            supa_error(e)
        }
    }
}

/// `POST` body for cancel-checkout. `discard` is the caller saying the person
/// agreed to lose the changes in the copy; without it they are never replaced.
#[derive(Deserialize)]
struct CancelBody {
    path: String,
    #[serde(default)]
    discard: bool,
}

/// `POST /cancel-checkout {path, discard?}`: release the caller's lock WITHOUT
/// checking in (no new version): the undo of a check-out. The copy goes back to
/// read-only, since the file is no longer checked out.
async fn cancel_checkout(State(state): State<Arc<BridgeState>>, Json(body): Json<CancelBody>) -> Response {
    finish(cancel_work(state, body.path, body.discard)).await
}

async fn cancel_work(state: Arc<BridgeState>, path: String, discard: bool) -> Response {
    let Some(file) = state.file_by_path(&path) else {
        return not_tracked(&path);
    };
    let Some(session) = state.session() else {
        return no_session();
    };
    // Before anything is released or replaced: a second cancel on a copy the
    // first one left alone must not be read as leave to replace it.
    if !file.lock.as_ref().map(|l| l.by_me).unwrap_or(false) {
        return not_checked_out();
    }
    let Some(_busy) = state.claim(&file.file_id) else {
        return busy(&file.name);
    };
    let name = &file.name;

    // The copy is settled FIRST, the lock given back after. The other way round
    // (as it was) a restore that fails leaves an edited, writable copy that
    // nobody has checked out, and the restore always failed: it went through
    // Get Latest, which refuses a writable copy, and a checked-out copy is one.
    let newest = match newest_version(&state, &session, &file.file_id).await {
        Ok(Some(v)) => v,
        Ok(None) => {
            return refuse(
                &state,
                StatusCode::CONFLICT,
                "no_version",
                format!("{name} has never been checked in, so there is no vault version to go back to. The check-out was not cancelled. Check it in, or discard it in the Helios window."),
            );
        }
        Err(e) => return supa_error(e),
    };
    let mut as_of = modified(&path);
    let copy = local_copy(&path, &newest.sha256).await;
    match cancel_step(&copy, discard) {
        CancelStep::Release => {}
        CancelStep::Fetch => {
            let payload = json!({ "op": "getLatest", "sha": newest.sha256, "destPath": path });
            if let Err(reason) = run_op(&state, payload, "the download did not complete").await {
                return refuse(
                    &state,
                    StatusCode::BAD_GATEWAY,
                    "restore_failed",
                    format!("{name} is not on this computer and the vault version could not be fetched ({reason}). It is still checked out to you."),
                );
            }
            as_of = modified(&path);
        }
        CancelStep::Restore => {
            let payload = json!({ "op": "restore", "sha": newest.sha256, "destPath": path });
            if let Err(reason) = run_op(&state, payload, "the download did not complete").await {
                eprintln!("bridge: cancel-checkout restore failed, nothing released: {reason}");
                return refuse(
                    &state,
                    StatusCode::BAD_GATEWAY,
                    "restore_failed",
                    format!("{name} could not be put back to the vault version ({reason}). It is still checked out to you and your changes are still on this computer. If it is open in SOLIDWORKS, close it, then try again."),
                );
            }
            state.owe_reload(&path);
            as_of = modified(&path);
        }
        // The task pane's question says the edits won't be added to the vault,
        // not that they are deleted, and the Explorer menu asks nothing.
        CancelStep::KeepChanges => {
            return refuse(
                &state,
                StatusCode::CONFLICT,
                "local_changes",
                format!("{name} has changes that are not in the vault, so the check-out was not cancelled and nothing was changed. Check it in to keep them. To throw them away, use Undo check-out in the Helios window."),
            );
        }
        CancelStep::RefuseUnreadable(e) => {
            return refuse(
                &state,
                StatusCode::CONFLICT,
                "local_state_unknown",
                format!("{name} on this computer could not be read ({e}), so Helios cannot tell whether it has changes. The check-out was not cancelled. Is it open in another program?"),
            );
        }
    }

    match supabase::cancel_checkout(&state.http, &session, &file.file_id).await {
        Ok(_) => {
            // Reflect the released lock immediately so a follow-up /status shows
            // "available" without waiting for the frontend's poll.
            state.clear_lock(&file.file_id);
            state.write_shell_state(); // refresh Explorer overlays/columns
            // Saved while this ran: read-only would make that newer edit look
            // like a clean copy, and sync would replace it.
            if modified(&path) != as_of {
                let message = format!("{name} was saved again while its check-out was cancelled. It is no longer checked out to you, and the newer edit was left writable on this computer. Check it out again to keep it.");
                let _ = state.emit("bridge://note", &json!({ "message": message }));
                return Json(json!({ "ok": true, "fileId": file.file_id, "savedAgain": true })).into_response();
            }
            // Re-protect the local copy: with the lock gone it must be read-only
            // again so nobody edits without checking out (mirrors check-in). The
            // mark means "clean copy" here, and by now it is one.
            mark_and_flip(&state, &path, true, "cancel", false);
            if copy == LocalCopy::Newest {
                note_base(&state, &path, &newest.sha256);
            }
            Json(json!({ "ok": true, "fileId": file.file_id })).into_response()
        }
        Err(e) => supa_error(e),
    }
}

/// Forward an op to the UI. `Err(reason)` when it did not happen.
async fn run_op(state: &Arc<BridgeState>, payload: serde_json::Value, fallback: &str) -> Result<serde_json::Value, String> {
    let reply = forward(state, payload).await.map_err(|(_, msg)| msg)?;
    if op_ok(&reply) {
        Ok(reply)
    } else {
        Err(reply.get("error").and_then(|e| e.as_str()).unwrap_or(fallback).to_string())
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
    finish(add_work(state, body.path)).await
}

async fn add_work(state: Arc<BridgeState>, path: String) -> Response {
    if state.session().is_none() {
        return no_session();
    }
    if state.file_by_path(&path).is_some() {
        return (StatusCode::CONFLICT, Json(json!({ "error": "already in the vault" }))).into_response();
    }
    let Some(_busy) = state.claim(&super::norm_path(&path)) else {
        return busy(path.rsplit(['/', '\\']).next().unwrap_or(&path));
    };
    let payload = json!({ "op": "add", "path": path });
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
    finish(checkin_work(state, body)).await
}

async fn checkin_work(state: Arc<BridgeState>, body: CheckinBody) -> Response {
    let Some(file) = state.file_by_path(&body.path) else {
        return not_tracked(&body.path);
    };
    let Some(session) = state.session() else {
        return no_session();
    };
    // Refuse a check-in for a file the caller doesn't hold: the UI would upload a
    // new blob and pdm_check_in would then reject it on the lock mismatch, leaving
    // an orphaned storage object and a confusing 502. Fail fast with a clear 409.
    if !file.lock.as_ref().map(|l| l.by_me).unwrap_or(false) {
        return not_checked_out();
    }
    let Some(_busy) = state.claim(&file.file_id) else {
        return busy(&file.name);
    };
    // What the upload is compared with. Not known (the lookup failed): the UI
    // still sends its base, only a file without any version sends none.
    let newest = newest_version(&state, &session, &file.file_id).await;
    let draft = file.latest_version_id.is_none() && matches!(&newest, Ok(None));
    let payload = json!({
        "op": "checkin",
        "fileId": file.file_id,
        "path": body.path,
        "comment": body.comment,
        "latestSha": newest.ok().flatten().map(|v| v.sha256),
        "draft": draft,
    });
    match forward(&state, payload).await {
        Ok(v) if op_ok(&v) => {
            state.clear_lock(&file.file_id); // check-in releases the lock
            state.write_shell_state(); // refresh Explorer overlays/columns
            // Point the file at its new latest version so /status is fresh.
            if let Some(vid) = v.get("versionId").and_then(|s| s.as_str()) {
                state.set_latest_version_id(&file.file_id, vid);
            }
            state.forget_version(&file.file_id);
            // Re-protect the local copy: with the lock released it must be
            // read-only again so nobody edits without checking out (mirrors the
            // in-app check-in). Best-effort. Not when it was saved again while
            // the upload ran: read-only would make that newer edit look like an
            // old clean copy, and sync would replace it.
            if !v.get("savedAgain").and_then(|b| b.as_bool()).unwrap_or(false) {
                mark_and_flip(&state, &body.path, true, "checkin", false);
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
    finish(get_latest_work(state, body)).await
}

async fn get_latest_work(state: Arc<BridgeState>, body: PathBody) -> Response {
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
    let Some(_busy) = state.claim(&file.file_id) else {
        return busy(&file.name);
    };
    let newest = match newest_version(&state, &session, &file.file_id).await {
        Ok(Some(v)) => v,
        Ok(None) => {
            return (StatusCode::CONFLICT, Json(json!({ "error": "file has no version yet" }))).into_response();
        }
        Err(e) => return supa_error(e),
    };
    let payload = json!({ "op": "getLatest", "sha": newest.sha256, "destPath": body.path });
    match forward(&state, payload).await {
        Ok(v) if op_ok(&v) => {
            state.owe_reload(&body.path);
            // The download leaves its copy writable. Nobody has it checked out
            // (unless the caller does), so it is a clean copy: marked as one.
            if !file.lock.as_ref().map(|l| l.by_me).unwrap_or(false) {
                if let Err(e) = crate::commands::set_readonly::set_path_readonly(body.path.clone(), true) {
                    eprintln!("bridge: read-only=true failed: {e}");
                }
            }
            Json(json!({ "ok": true, "result": v })).into_response()
        }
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
    payload: serde_json::Value,
) -> Result<serde_json::Value, (StatusCode, String)> {
    forward_within(state, payload, std::time::Duration::from_secs(180)).await
}

async fn forward_within(
    state: &Arc<BridgeState>,
    mut payload: serde_json::Value,
    wait: std::time::Duration,
) -> Result<serde_json::Value, (StatusCode, String)> {
    let (id, rx) = state.register_pending();
    payload["id"] = json!(id);
    if let Err(e) = state.emit("bridge://op", &payload) {
        state.drop_pending(&id);
        return Err((StatusCode::SERVICE_UNAVAILABLE, e));
    }
    match tokio::time::timeout(wait, rx).await {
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::time::Duration;

    // Functions only, never a BridgeState: see the note in bridge/mod.rs tests.

    /// The add-in stops waiting after 15 s. What runs after the upload (the
    /// lock, the version, the read-only mark) must still happen.
    #[test]
    fn work_runs_to_its_end_when_the_caller_hangs_up() {
        // The runtime the bridge is served on.
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        rt.block_on(async {
            let slow = |done: Arc<AtomicBool>, ms: u64| async move {
                tokio::time::sleep(Duration::from_millis(ms)).await;
                done.store(true, Ordering::SeqCst);
            };
            // As it was: dropped with the request, the rest never runs. Far longer
            // than the caller waits, so a stalled machine cannot let it finish first.
            let plain = Arc::new(AtomicBool::new(false));
            let _ = tokio::time::timeout(Duration::from_millis(5), slow(plain.clone(), 30_000)).await;
            // As it is now.
            let kept = Arc::new(AtomicBool::new(false));
            let _ = tokio::time::timeout(Duration::from_millis(5), to_the_end(slow(kept.clone(), 60))).await;
            // Waited for, not timed: a busy machine must not fail it.
            for _ in 0..1000 {
                if kept.load(Ordering::SeqCst) {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
            assert!(!plain.load(Ordering::SeqCst), "a handler awaited in place stops with its caller");
            assert!(kept.load(Ordering::SeqCst), "the finish step ran although nobody waited");
        });
    }

    #[test]
    fn a_check_out_never_leaves_an_older_copy_looking_current() {
        let step = |c: LocalCopy, unsaved: bool| checkout_step(&c, unsaved);
        assert_eq!(step(LocalCopy::Newest, false), CheckoutStep::Take);
        assert_eq!(step(LocalCopy::Newest, true), CheckoutStep::Take);
        // Clean and read-only, or not here: the newest is fetched first.
        assert_eq!(step(LocalCopy::Differs { readonly: true }, false), CheckoutStep::Fetch);
        assert_eq!(step(LocalCopy::Missing, false), CheckoutStep::Fetch);
        // Anything else is refused unless it is proven to sit on the newest.
        assert_eq!(step(LocalCopy::Differs { readonly: false }, false), CheckoutStep::ProveBase);
        assert_eq!(step(LocalCopy::Differs { readonly: true }, true), CheckoutStep::RefuseUnsaved);
        assert_eq!(
            step(LocalCopy::Unreadable("sharing violation".into()), false),
            CheckoutStep::RefuseUnreadable("sharing violation".into())
        );
    }

    #[test]
    fn a_cancel_never_replaces_changes_nobody_agreed_to_lose() {
        let edited = LocalCopy::Differs { readonly: false };
        assert_eq!(cancel_step(&edited, false), CancelStep::KeepChanges);
        assert_eq!(cancel_step(&edited, true), CancelStep::Restore);
        // Nothing of the person's is in these: the lock just goes back.
        assert_eq!(cancel_step(&LocalCopy::Newest, false), CancelStep::Release);
        assert_eq!(cancel_step(&LocalCopy::Missing, false), CancelStep::Fetch);
        assert_eq!(cancel_step(&LocalCopy::Differs { readonly: true }, false), CancelStep::Release);
        // Not knowing is not leave to replace, even when told to discard.
        assert_eq!(
            cancel_step(&LocalCopy::Unreadable("denied".into()), true),
            CancelStep::RefuseUnreadable("denied".into())
        );
    }

    #[test]
    fn the_copy_on_disk_is_compared_by_its_bytes() {
        // sha256("hello")
        const HELLO: &str = "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824";
        let dir = std::env::temp_dir().join(format!("helios_bridge_copy_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("part.sldprt");
        let path = file.to_string_lossy().to_string();
        let look = |sha: &str| tauri::async_runtime::block_on(local_copy(&path, sha));

        assert_eq!(look(HELLO), LocalCopy::Missing);
        std::fs::write(&file, b"hello").unwrap();
        assert_eq!(look(HELLO), LocalCopy::Newest);
        assert_eq!(look(&HELLO.to_uppercase()), LocalCopy::Newest);
        assert_eq!(look("00"), LocalCopy::Differs { readonly: false });
        crate::commands::set_readonly::set_path_readonly(path.clone(), true).unwrap();
        assert_eq!(look("00"), LocalCopy::Differs { readonly: true });
        assert_eq!(look(HELLO), LocalCopy::Newest);

        crate::commands::set_readonly::set_path_readonly(path.clone(), false).unwrap();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn reads_the_newest_version_row() {
        let row = json!({ "id": "v8", "version_num": 8, "sha256": "abc", "revision": null });
        assert_eq!(newest_of(&row), Some(Newest { id: "v8".into(), num: 8, sha256: "abc".into() }));
        // A file without a version answers Null.
        assert_eq!(newest_of(&serde_json::Value::Null), None);
    }
}
