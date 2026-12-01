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

use super::{mark_readonly, ops::{self, OpErr}, stat, supabase, BridgeState};

tokio::task_local! {
    /// Told when the UI has gone quiet over the work of this request (see `finish`).
    static QUIET: Arc<tokio::sync::Notify>;
}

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
        // For the task pane: small answers in place of the whole list, and what
        // the copies on this computer are. All of these only read.
        .route("/browse", get(browse))
        .route("/search", get(search))
        .route("/mine", get(mine))
        .route("/local", post(local))
        .route("/show", post(show))
        .route("/people", get(people))
        .route("/picture", get(picture))
        .route("/home", get(home))
        .route("/recent", get(recent))
        .route("/refs", get(refs))
        .route("/resolve", post(resolve))
        .route("/version-copy", post(version_copy))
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
                let _ = state.emit("bridge://ping", &serde_json::Value::Null);
            }
            if let Some(not_yet) = not_yet(&state, req.uri().path()) {
                return not_yet;
            }
            next.run(req).await
        }
        _ => (StatusCode::UNAUTHORIZED, "bad or missing bearer token").into_response(),
    }
}

/// Before a file list of the person who is signed in has come, nothing is known of any
/// file: said from an empty list, everything is "not in the vault".
fn not_yet(state: &Arc<BridgeState>, path: &str) -> Option<Response> {
    if matches!(path, "/health" | "/people" | "/sw-docs") {
        return None;
    }
    let inner = state.read();
    if inner.session.is_none() {
        return Some(no_session());
    }
    if inner.ready() {
        return None;
    }
    let (code, error) = if state.ui(|u| u.no_folder) {
        ("no_folder", "No Helios folder is chosen on this computer. Choose one in Helios.")
    } else {
        ("not_ready", "Helios is still starting. This fills in by itself.")
    };
    Some((StatusCode::SERVICE_UNAVAILABLE, Json(json!({ "error": error, "code": code }))).into_response())
}

/// Liveness + readiness probe. The add-in polls this to know the bridge is up
/// and whether Helios has a signed-in session / configured vault yet.
async fn health(State(state): State<Arc<BridgeState>>) -> impl IntoResponse {
    let theme = state.theme();
    let inner = state.read();
    // Signed-in identity so the add-in can show "Connected · <name>".
    let user = inner.session.as_ref().map(|s| {
        json!({ "displayName": s.display_name, "email": s.email, "userId": s.user_id })
    });
    let now = super::now_ms();
    let age = |at: Option<u64>| at.map(|a| now.saturating_sub(a));
    let work: Vec<serde_json::Value> = state
        .working()
        .iter()
        .map(|w| json!({ "op": w.op, "name": w.name, "path": w.path, "forMs": now.saturating_sub(w.since) }))
        .collect();
    Json(json!({
        "ok": true,
        "service": "helios-vault-bridge",
        "pid": std::process::id(),
        // A list of this person has come; false: nothing is said of any file yet.
        "ready": inner.ready(),
        "noFolder": state.ui(|u| u.no_folder),
        "uiReady": state.ops.ready(),
        "uiAgeMs": state.ops.beat_age(),
        "locksAgeMs": age(inner.fresh.locks_at),
        "filesAgeMs": age(inner.fresh.files_at),
        "offline": inner.fresh.offline,
        "serverError": inner.fresh.error,
        "signInRanOut": inner.sign_in_ran_out,
        "working": work,
        "hasSession": inner.session.is_some(),
        "user": user,
        "vaultRoot": inner.snapshot.vault_root,
        "files": inner.snapshot.files.len(),
        "api": 3,
        "theme": theme,
        "serverOk": inner.fresh.server_ok.or_else(|| state.ui(|u| u.server_ok)),
        "sync": state.ui(|u| u.sync.clone()),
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
        if state.unread(&q.path) {
            return vault_not_read();
        }
        return Json(json!({ "tracked": false, "path": q.path })).into_response();
    };

    let row = match (state.cached_version(&f.file_id), state.session()) {
        (Some(row), _) => Some(row),
        (None, Some(session)) => {
            match once_more(&state, session, |s| async { let s = s; supabase::get_newest_version(&state.http, &s, &f.file_id).await }).await {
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
    let row = row.filter(|v| v.is_object());
    let (here, local_version) = match &row {
        Some(v) => here_shown(&state, &f, v).await,
        // Nothing is compared with nothing.
        None => (None, None),
    };
    let latest = row.map(|v| {
        json!({
            "versionNum": v.get("version_num"),
            "sha256": v.get("sha256"),
            "revision": v.get("revision"),
            "author": author_of(&state, &v),
            "at": v.get("created_at"),
            "note": v.get("comment"),
            "size": v.get("size_bytes"),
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
        "here": here,
        "localVersion": local_version,
        "autoSync": f.vault_id.as_deref().and_then(|v| state.ui(|u| u.auto_sync.get(v).copied())),
        "leftOut": f.left_out,
    }))
    .into_response()
}

/// Who made a version, as the app's own nameOf says it: somebody no list names (they
/// left, or the version was imported) is said to be that. None only while the names are
/// on their way.
fn author_of(state: &Arc<BridgeState>, row: &serde_json::Value) -> Option<String> {
    let id = row.get("author_id").and_then(|a| a.as_str());
    state.ui(|u| author_name(&u.people, id))
}

fn author_name(people: &std::collections::HashMap<String, String>, id: Option<&str>) -> Option<String> {
    if people.is_empty() {
        return None;
    }
    Some(id.and_then(|i| people.get(i).cloned()).unwrap_or_else(|| "Unknown member".into()))
}

/// What the copy on this computer is, next to the newest version. For showing:
/// nothing acts on it (see [`local_copy`], which every write goes by).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Here {
    NotHere,
    Current,
    /// An older version nobody touched.
    Behind,
    Edited,
}

impl Here {
    fn word(self) -> &'static str {
        match self {
            Here::NotHere => "notHere",
            Here::Current => "current",
            Here::Behind => "behind",
            Here::Edited => "edited",
        }
    }
}

/// `known`: which version these bytes are, None for none of them. A copy that is
/// checked out to me and an older version may have been put back on purpose, as work.
fn here_of(copy: &LocalCopy, by_me: bool, known: Option<i64>, newest: i64) -> Option<Here> {
    Some(match copy {
        LocalCopy::Missing => Here::NotHere,
        LocalCopy::Newest => Here::Current,
        LocalCopy::Differs { readonly } => match known {
            Some(n) if n < newest && (*readonly || !by_me) => Here::Behind,
            _ => Here::Edited,
        },
        LocalCopy::Unreadable(_) => return None,
    })
}

/// The word for the copy here, and which version it is when that is known.
async fn here_shown(
    state: &Arc<BridgeState>,
    f: &super::SnapshotFile,
    newest: &serde_json::Value,
) -> (Option<&'static str>, Option<i64>) {
    let (Some(num), Some(sha)) = (
        newest.get("version_num").and_then(|n| n.as_i64()),
        newest.get("sha256").and_then(|s| s.as_str()),
    ) else {
        return (None, None);
    };
    let readonly = match stat(&f.local_path).await {
        Ok(m) => m.permissions().readonly(),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return (Some(Here::NotHere.word()), None),
        Err(_) => return (None, None),
    };
    let Ok(local) = state.shown_sha(&f.local_path).await else {
        return (None, None);
    };
    if local.eq_ignore_ascii_case(sha) {
        return (Some(Here::Current.word()), Some(num));
    }
    let by_me = f.lock.as_ref().map(|l| l.by_me).unwrap_or(false);
    let known = match state.version_of_bytes(&f.file_id, &local) {
        Some(k) => k,
        None => {
            let Some(session) = state.session() else { return (None, None) };
            match once_more(state, session, |s| async { let s = s; supabase::version_num_of(&state.http, &s, &f.file_id, &local).await }).await {
                Ok(k) => {
                    state.remember_bytes(&f.file_id, &local, k);
                    k
                }
                // Not answered is not "edited".
                Err(_) => return (None, None),
            }
        }
    };
    // Checked in from elsewhere a moment ago: the row in the cache is the older one.
    let word = match known {
        Some(n) if n > num => Some(Here::Current),
        _ => here_of(&LocalCopy::Differs { readonly }, by_me, known, num),
    };
    (word.map(Here::word), known)
}

/// `GET /versions?path=` — full version history for the file at this path.
async fn versions(State(state): State<Arc<BridgeState>>, Query(q): Query<PathQuery>) -> Response {
    let Some(file) = state.file_by_path(&q.path) else {
        return not_tracked(&q.path);
    };
    let Some(session) = state.session() else {
        return no_session();
    };
    let head = state.head_of(&file);
    let rows = match state.kept("versions", &file, None) {
        Some(rows) => Ok(rows),
        None => {
            let r = once_more(&state, session, |s| async { let s = s; supabase::get_versions(&state.http, &s, &file.file_id).await }).await;
            if let Ok(rows) = &r {
                state.keep("versions", &file, &head, rows);
            }
            r
        }
    };
    match rows {
        Ok(mut rows) => {
            // Who, by name: from what is known now, as the names may come after the rows.
            for r in rows.as_array_mut().into_iter().flatten() {
                let author = author_of(&state, r);
                if let Some(o) = r.as_object_mut() {
                    o.insert("author".into(), json!(author));
                }
            }
            Json(json!({ "fileId": file.file_id, "versions": rows })).into_response()
        }
        Err(e) => supa_error(e),
    }
}

/// Set the copy's read-only mark and have the UI bring an open SOLIDWORKS session
/// along (`bridge://sw-flip`, see BridgeOpHandler). `marked` false: the disk did
/// not take it, which the user has to hear about. `reload`: newer bytes were just
/// put on disk, so SOLIDWORKS loads them instead of unlocking what it holds.
async fn mark_and_flip(state: &Arc<BridgeState>, path: &str, readonly: bool, reason: &str, reload: bool) {
    let marked = match mark_readonly(path, readonly).await {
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
    let quiet = Arc::new(tokio::sync::Notify::new());
    finish_within(quiet.clone(), QUIET.scope(quiet, work)).await
}

/// The caller is told that it is not known once `quiet` is; the work goes on, and what
/// follows it (the lock, the version, the read-only mark) happens when it ends.
async fn finish_within<F>(quiet: Arc<tokio::sync::Notify>, work: F) -> Response
where
    F: Future<Output = Response> + Send + 'static,
{
    tokio::select! {
        r = to_the_end(work) => match r {
            Some(r) => r,
            None => op_err(OpErr::unknown("Helios could not finish this. It may or may not have gone through.")),
        },
        _ = quiet.notified() => op_err(OpErr {
            status: StatusCode::GATEWAY_TIMEOUT,
            code: "unknown",
            message: "Helios has gone quiet over this. It may or may not have gone through.".into(),
        }),
    }
}

fn op_err(e: OpErr) -> Response {
    (e.status, Json(json!({ "error": e.message, "code": e.code }))).into_response()
}

/// Read as the person signed in. A token the server refuses is renewed once: Helios was
/// asleep, and its own timer for that is late.
async fn once_more<T, F, Fut>(state: &Arc<BridgeState>, session: super::Session, read: F) -> Result<T, supabase::SupaError>
where
    F: Fn(super::Session) -> Fut,
    Fut: Future<Output = Result<T, supabase::SupaError>>,
{
    let old = session.access_token.clone();
    let r = again_when_renewed(session, read, state.renewed(&old)).await;
    if r.is_ok() {
        state.signed_in_after_all();
    }
    r
}

async fn again_when_renewed<T, F, Fut>(
    session: super::Session,
    read: F,
    renew: impl Future<Output = Option<super::Session>>,
) -> Result<T, supabase::SupaError>
where
    F: Fn(super::Session) -> Fut,
    Fut: Future<Output = Result<T, supabase::SupaError>>,
{
    match read(session).await {
        Err(e) if e.status == 401 => match renew.await {
            Some(s) => read(s).await,
            None => Err(e),
        },
        r => r,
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
    let row = once_more(state, session.clone(), |s| async { let s = s; supabase::get_newest_version(&state.http, &s, file_id).await }).await?;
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
    let readonly = match stat(path).await {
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

async fn modified(path: &str) -> Option<std::time::SystemTime> {
    stat(path).await.and_then(|m| m.modified()).ok()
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
    let Some(_busy) = state.claim(&file.file_id, "checkout", &file.name, &path) else {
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
    let reprotect = || async {
        if fetched {
            state.owe_reload(&path);
            if let Err(e) = mark_readonly(&path, true).await {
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
                    reprotect().await;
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
            mark_and_flip(&state, &path, false, "checkin", reload).await;
            // The copy is the newest version (a fetch records that itself).
            if let (Some(v), true) = (&newest, is_newest) {
                note_base(&state, &path, &v.sha256);
            }
            // `fetched`: for an add-in that reloads the document itself.
            Json(json!({ "ok": true, "fileId": file.file_id, "lock": lock, "fetched": fetched, "reload": reload })).into_response()
        }
        Err(e) => {
            if e.unanswered {
                // The lock may be theirs: read-only, their own check-out would look like a clean
                // copy, and sync would put another one over what they do in it.
                if fetched {
                    state.owe_reload(&path);
                }
                state.unanswered();
            } else {
                reprotect().await;
            }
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
    /// Only say whether it would be refused: nothing is released or replaced.
    /// The task pane asks before it has SOLIDWORKS let go of the file.
    #[serde(default)]
    check: bool,
}

/// `POST /cancel-checkout {path, discard?}`: release the caller's lock WITHOUT
/// checking in (no new version): the undo of a check-out. The copy goes back to
/// read-only, since the file is no longer checked out.
async fn cancel_checkout(State(state): State<Arc<BridgeState>>, Json(body): Json<CancelBody>) -> Response {
    finish(cancel_work(state, body.path, body.discard, body.check)).await
}

async fn cancel_work(state: Arc<BridgeState>, path: String, discard: bool, check: bool) -> Response {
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
    let Some(_busy) = state.claim(&file.file_id, "cancel", &file.name, &path) else {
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
    let mut as_of = modified(&path).await;
    let copy = local_copy(&path, &newest.sha256).await;
    let step = cancel_step(&copy, discard);
    if check && !matches!(step, CancelStep::KeepChanges | CancelStep::RefuseUnreadable(_)) {
        return Json(json!({ "ok": true, "checked": true, "fileId": file.file_id })).into_response();
    }
    match step {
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
            as_of = modified(&path).await;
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
            as_of = modified(&path).await;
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
            if modified(&path).await != as_of {
                let message = format!("{name} was saved again while its check-out was cancelled. It is no longer checked out to you, and the newer edit was left writable on this computer. Check it out again to keep it.");
                let _ = state.emit("bridge://note", &json!({ "message": message }));
                return Json(json!({ "ok": true, "fileId": file.file_id, "savedAgain": true })).into_response();
            }
            // Re-protect the local copy: with the lock gone it must be read-only
            // again so nobody edits without checking out (mirrors check-in). The
            // mark means "clean copy" here, and by now it is one.
            mark_and_flip(&state, &path, true, "cancel", false).await;
            if copy == LocalCopy::Newest {
                note_base(&state, &path, &newest.sha256);
            }
            Json(json!({ "ok": true, "fileId": file.file_id })).into_response()
        }
        Err(e) => {
            if e.unanswered {
                state.unanswered();
            }
            supa_error(e)
        }
    }
}

/// Forward an op to the UI. `Err(reason)` when it did not happen.
async fn run_op(state: &Arc<BridgeState>, payload: serde_json::Value, fallback: &str) -> Result<serde_json::Value, String> {
    let reply = forward(state, payload).await.map_err(|e| e.message)?;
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

/// One file as the pane lists it.
fn item(f: &super::SnapshotFile, root: &str) -> serde_json::Value {
    json!({
        "path": f.local_path,
        "name": f.name,
        "folder": folder_of(&f.local_path, root),
        "vault": f.vault_name,
        "fileId": f.file_id,
        "tracked": true,
        "leftOut": f.left_out,
        "checkedOut": f.lock.is_some(),
        "checkedOutByMe": f.lock.as_ref().map(|l| l.by_me).unwrap_or(false),
        "lock": f.lock,
    })
}

/// The path under the Helios folder, with forward slashes.
fn rel_of<'a>(path: &'a str, root: &str) -> &'a str {
    let root = root.trim_end_matches(['/', '\\']);
    match path.get(root.len()..) {
        Some(rest)
            if !root.is_empty()
                && super::norm_path(&path[..root.len()]) == super::norm_path(root)
                && rest.starts_with(['/', '\\']) =>
        {
            &rest[1..]
        }
        _ => path,
    }
}

fn folder_of(path: &str, root: &str) -> String {
    let rel = rel_of(path, root).replace('\\', "/");
    rel.rsplit_once('/').map(|(d, _)| d.to_string()).unwrap_or_default()
}

/// A folder in `/browse`: how much is under it, and whether somebody has any.
#[derive(Default)]
struct FolderSum {
    files: usize,
    left_out: usize,
    mine: usize,
    others: usize,
}

/// What is directly in `dir` (under the root, forward slashes, "" for the top).
fn list_dir<'a>(
    files: &'a [super::SnapshotFile],
    root: &str,
    dir: &str,
) -> (std::collections::BTreeMap<String, FolderSum>, Vec<&'a super::SnapshotFile>) {
    let want = super::norm_path(dir);
    let mut folders: std::collections::BTreeMap<String, FolderSum> = Default::default();
    let mut here = Vec::new();
    for f in files {
        let folder = folder_of(&f.local_path, root);
        let low = super::norm_path(&folder);
        if low == want {
            here.push(f);
            continue;
        }
        let rest = if want.is_empty() {
            Some(folder.as_str())
        } else {
            (low.starts_with(&want) && low.as_bytes().get(want.len()) == Some(&b'/')).then(|| &folder[want.len() + 1..])
        };
        let Some(name) = rest.and_then(|r| r.split('/').next()).filter(|n| !n.is_empty()) else { continue };
        let sum = folders.entry(name.to_string()).or_default();
        sum.files += 1;
        sum.left_out += usize::from(f.left_out);
        match &f.lock {
            Some(l) if l.by_me => sum.mine += 1,
            Some(_) => sum.others += 1,
            None => {}
        }
    }
    (folders, here)
}

#[derive(Deserialize)]
struct DirQuery {
    #[serde(default)]
    dir: String,
}

/// `GET /browse?dir=`: one folder of the vaults, as the whole list is several
/// megabytes and the pane shows one folder.
async fn browse(State(state): State<Arc<BridgeState>>, Query(q): Query<DirQuery>) -> Response {
    let inner = state.read();
    let root = inner.snapshot.vault_root.clone().unwrap_or_default();
    let (folders, mut files) = list_dir(&inner.snapshot.files, &root, &q.dir);
    files.sort_by_key(|f| f.name.to_ascii_lowercase());
    let folders: Vec<serde_json::Value> = folders
        .iter()
        .map(|(name, s)| json!({ "name": name, "files": s.files, "mine": s.mine, "others": s.others, "leftOut": s.left_out == s.files }))
        .collect();
    let files: Vec<serde_json::Value> = files.iter().map(|f| item(f, &root)).collect();
    Json(json!({ "vaultRoot": inner.snapshot.vault_root, "dir": q.dir, "folders": folders, "files": files })).into_response()
}

#[derive(Deserialize)]
struct SearchQuery {
    #[serde(default)]
    q: String,
}
const SEARCH_MAX: usize = 100;

/// Every word is in the name or in the folder. Names that hold all of them first.
fn search_files<'a>(files: &'a [super::SnapshotFile], root: &str, q: &str) -> (usize, Vec<&'a super::SnapshotFile>) {
    let words: Vec<String> = q.to_lowercase().split_whitespace().map(str::to_string).collect();
    if words.is_empty() {
        return (0, Vec::new());
    }
    let mut hits: Vec<(u8, String, &super::SnapshotFile)> = files
        .iter()
        .filter_map(|f| {
            let name = f.name.to_lowercase();
            let rank = if name.starts_with(&words[0]) && words.iter().all(|w| name.contains(w.as_str())) {
                0
            } else if words.iter().all(|w| name.contains(w.as_str())) {
                1
            } else {
                let folder = folder_of(&f.local_path, root).to_lowercase();
                if !words.iter().all(|w| name.contains(w.as_str()) || folder.contains(w.as_str())) {
                    return None;
                }
                2
            };
            Some((rank, name, f))
        })
        .collect();
    let total = hits.len();
    hits.sort_by(|a, b| (a.0, &a.1).cmp(&(b.0, &b.1)));
    (total, hits.into_iter().take(SEARCH_MAX).map(|(_, _, f)| f).collect())
}

/// `GET /search?q=`
async fn search(State(state): State<Arc<BridgeState>>, Query(q): Query<SearchQuery>) -> Response {
    let inner = state.read();
    let root = inner.snapshot.vault_root.clone().unwrap_or_default();
    let (total, hits) = search_files(&inner.snapshot.files, &root, &q.q);
    let items: Vec<serde_json::Value> = hits.into_iter().map(|f| item(f, &root)).collect();
    Json(json!({ "items": items, "total": total })).into_response()
}

/// `GET /mine`: what the signed-in person has checked out, in every vault.
async fn mine(State(state): State<Arc<BridgeState>>) -> Response {
    let inner = state.read();
    let root = inner.snapshot.vault_root.clone().unwrap_or_default();
    let mut files: Vec<&super::SnapshotFile> =
        inner.snapshot.files.iter().filter(|f| f.lock.as_ref().is_some_and(|l| l.by_me)).collect();
    files.sort_by_key(|f| f.name.to_ascii_lowercase());
    let items: Vec<serde_json::Value> = files.into_iter().map(|f| item(f, &root)).collect();
    Json(json!({ "items": items })).into_response()
}

const LOCAL_MAX: usize = 100;

/// `POST /local {paths:[…]}`: what the copies of these vault files are. Reads
/// them (once, see `HashCache`), so the pane asks in small portions. Paths that
/// are no vault files are left out: this is no way to probe the disk.
async fn local(State(state): State<Arc<BridgeState>>, Json(body): Json<BatchBody>) -> Response {
    let files: Vec<(String, super::SnapshotFile)> =
        body.paths.iter().take(LOCAL_MAX).filter_map(|p| state.file_by_path(p).map(|f| (p.clone(), f))).collect();
    let Some(session) = state.session() else {
        return no_session();
    };
    let ask: Vec<String> = files
        .iter()
        .filter_map(|(_, f)| f.latest_version_id.clone())
        .filter(|id| state.version_by_id(id).is_none() && id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-'))
        .collect();
    if !ask.is_empty() {
        match once_more(&state, session, |s| async { let s = s; supabase::versions_by_ids(&state.http, &s, &ask).await }).await {
            Ok(rows) => state.remember_versions_by_id(rows.as_array().map(Vec::as_slice).unwrap_or_default()),
            Err(e) => return supa_error(e),
        }
    }
    let years = state.saved_in(&files.iter().map(|(_, f)| f.local_path.clone()).collect::<Vec<_>>()).await;
    let mut items = Vec::with_capacity(files.len());
    for ((path, f), year) in files.iter().zip(years) {
        let Some(row) = f.latest_version_id.as_deref().and_then(|id| state.version_by_id(id)) else { continue };
        let (here, num) = here_shown(&state, f, &row).await;
        items.push(json!({ "path": path, "here": here, "localVersion": num, "latestNum": row.get("version_num"), "savedIn": year }));
    }
    Json(json!({ "items": items })).into_response()
}

/// `GET /people`: who is who in the pane, and the colour of their face.
async fn people(State(state): State<Arc<BridgeState>>) -> Response {
    let me = state.session().map(|s| s.display_name.or(s.email));
    let faces = state.ui(|u| u.faces.clone());
    Json(json!({ "me": me, "faces": faces })).into_response()
}

#[derive(Deserialize)]
struct PictureQuery {
    path: String,
    /// An older version's bytes, from what this computer has seen.
    #[serde(default)]
    sha: Option<String>,
    #[serde(default)]
    size: Option<String>,
}

/// `GET /picture?path=`: the picture SOLIDWORKS saved in a vault file, as Helios
/// shows it. Vault files only, inside the Helios folder only (`part_preview`
/// checks the second again).
async fn picture(State(state): State<Arc<BridgeState>>, Query(q): Query<PictureQuery>) -> Response {
    let Some(file) = state.file_by_path(&q.path) else {
        return not_tracked(&q.path);
    };
    let (Some(app), Some(root)) = (state.app_handle().cloned(), state.read().snapshot.vault_root.clone()) else {
        return Json(json!({ "status": "none" })).into_response();
    };
    let reply = match q.sha {
        Some(sha) => crate::commands::part_preview::cached_part_preview(app, sha, q.size).await,
        None => crate::commands::part_preview::part_preview(app, root, file.local_path, None, q.size).await.map(Some),
    };
    match reply {
        Ok(Some(r)) => Json(json!(r)).into_response(),
        Ok(None) => Json(json!({ "status": "none" })).into_response(),
        // Not here, or held by another program: nothing is known, which is not "none".
        Err(e) => (StatusCode::NOT_FOUND, Json(json!({ "error": e, "code": "no_picture" }))).into_response(),
    }
}

/// `GET /home`: what is newer in the vault that is open in Helios.
async fn home(State(state): State<Arc<BridgeState>>) -> Response {
    let (ids, vault) = state.ui(|u| (u.updates.iter().cloned().collect::<std::collections::HashSet<_>>(), u.updates_for.clone()));
    let inner = state.read();
    let root = inner.snapshot.vault_root.clone().unwrap_or_default();
    let mut files: Vec<&super::SnapshotFile> = inner.snapshot.files.iter().filter(|f| ids.contains(&f.file_id)).collect();
    files.sort_by_key(|f| f.name.to_ascii_lowercase());
    let items: Vec<serde_json::Value> = files.into_iter().map(|f| item(f, &root)).collect();
    let name = vault.as_deref().and_then(|v| inner.snapshot.files.iter().find(|f| f.vault_id.as_deref() == Some(v)).and_then(|f| f.vault_name.clone()));
    Json(json!({ "updates": items, "updatesFor": name, "known": vault.is_some() })).into_response()
}

/// `GET /recent`: the team's last check-ins, of files the person has.
async fn recent(State(state): State<Arc<BridgeState>>) -> Response {
    let Some(session) = state.session() else {
        return no_session();
    };
    let rows = match state.recent_cached() {
        Some(r) => r,
        None => match once_more(&state, session, |s| async { let s = s; supabase::recent_versions(&state.http, &s).await }).await {
            Ok(r) => {
                state.remember_recent(r.clone());
                r
            }
            Err(e) => return supa_error(e),
        },
    };
    let inner = state.read();
    let root = inner.snapshot.vault_root.clone().unwrap_or_default();
    let by_id: std::collections::HashMap<&str, &super::SnapshotFile> = inner.snapshot.files.iter().map(|f| (f.file_id.as_str(), f)).collect();
    let items: Vec<serde_json::Value> = rows
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|r| {
            let f = by_id.get(r.get("file_id")?.as_str()?)?;
            let mut i = item(f, &root);
            let o = i.as_object_mut()?;
            o.insert("versionNum".into(), json!(r.get("version_num")));
            o.insert("author".into(), json!(author_of(&state, r)));
            o.insert("at".into(), json!(r.get("created_at")));
            o.insert("note".into(), json!(r.get("comment")));
            Some(i)
        })
        .take(40)
        .collect();
    Json(json!({ "items": items })).into_response()
}

/// Where a path that leads nowhere on this computer may have meant.
enum Meant<'a> {
    /// The same place under the Helios folder: `...\\CAR1\\Chassis\\Tab.SLDPRT` of somebody else's disk.
    Place(&'a super::SnapshotFile),
    /// The only vault file of that name: a guess, to look at and to get, never to act on.
    Name(&'a super::SnapshotFile),
    Many(usize),
    None,
}

/// The vault files by where they are under the root, and by name.
struct Places<'a> {
    by_rel: std::collections::HashMap<String, &'a super::SnapshotFile>,
    by_name: std::collections::HashMap<String, Vec<&'a super::SnapshotFile>>,
    tops: std::collections::HashSet<String>,
}

impl<'a> Places<'a> {
    fn of(files: &'a [super::SnapshotFile], root: &str) -> Self {
        let mut p = Places { by_rel: Default::default(), by_name: Default::default(), tops: Default::default() };
        for f in files {
            let rel = super::norm_path(rel_of(&f.local_path, root));
            if let Some((top, _)) = rel.split_once('/') {
                p.tops.insert(top.to_string());
            }
            p.by_name.entry(f.name.to_lowercase()).or_default().push(f);
            p.by_rel.insert(rel, f);
        }
        p
    }

    /// An assembly keeps the path it was saved with, on whoever's computer that was.
    /// Only text is looked at: no path is tried on any disk.
    fn meant(&self, stored: &str) -> Meant<'a> {
        let path = super::norm_path(stored);
        let segs: Vec<&str> = path.split('/').collect();
        for i in 0..segs.len() {
            // From a folder called like a vault on: the longest such tail first.
            if self.tops.contains(segs[i]) {
                if let Some(f) = self.by_rel.get(&segs[i..].join("/")) {
                    return Meant::Place(f);
                }
            }
        }
        let name = stored.rsplit(['/', '\\']).next().unwrap_or("").to_lowercase();
        match self.by_name.get(&name).map(Vec::as_slice) {
            Some([f]) => Meant::Name(f),
            Some(many) if !many.is_empty() => Meant::Many(many.len()),
            _ => Meant::None,
        }
    }
}

/// `POST /resolve {paths:[…]}`: for paths that SOLIDWORKS did not find, what they
/// meant in the vaults. `match`: place | name | many | none.
async fn resolve(State(state): State<Arc<BridgeState>>, Json(body): Json<BatchBody>) -> Response {
    let inner = state.read();
    let root = inner.snapshot.vault_root.clone().unwrap_or_default();
    let places = Places::of(&inner.snapshot.files, &root);
    let items: Vec<serde_json::Value> = body
        .paths
        .iter()
        .take(2000)
        .map(|p| match places.meant(p) {
            Meant::Place(f) => json!({ "path": p, "match": "place", "file": item(f, &root) }),
            Meant::Name(f) => json!({ "path": p, "match": "name", "file": item(f, &root) }),
            Meant::Many(n) => json!({ "path": p, "match": "many", "count": n }),
            Meant::None => json!({ "path": p, "match": "none" }),
        })
        .collect();
    Json(json!({ "items": items })).into_response()
}

/// Drawings of a model, or the model of a drawing: the same name in the same
/// vault, the nearest folder first.
fn same_name<'a>(files: &'a [super::SnapshotFile], of: &super::SnapshotFile) -> Vec<&'a super::SnapshotFile> {
    let split = |n: &str| n.rsplit_once('.').map(|(s, e)| (s.to_lowercase(), e.to_lowercase())).unwrap_or((n.to_lowercase(), String::new()));
    let (stem, ext) = split(&of.name);
    let want: &[&str] = if ext == "slddrw" { &["sldprt", "sldasm"] } else { &["slddrw"] };
    let mut hits: Vec<&super::SnapshotFile> = files
        .iter()
        .filter(|f| f.vault_name == of.vault_name && f.file_id != of.file_id)
        .filter(|f| {
            let (s, e) = split(&f.name);
            s == stem && want.contains(&e.as_str())
        })
        .collect();
    let dir = |p: &str| super::norm_path(p).rsplit_once('/').map(|(d, _)| d.to_string()).unwrap_or_default();
    let home = dir(&of.local_path);
    hits.sort_by_key(|f| (dir(&f.local_path) != home, f.local_path.len()));
    hits
}

/// `GET /refs?path=`: what uses this file, what it uses, and its drawing, from
/// what check-ins recorded. An assembly nobody has checked in since has none.
async fn refs(State(state): State<Arc<BridgeState>>, Query(q): Query<PathQuery>) -> Response {
    let Some(file) = state.file_by_path(&q.path) else {
        return not_tracked(&q.path);
    };
    let Some(session) = state.session() else {
        return no_session();
    };
    let was = session.clone();
    let head = state.head_of(&file);
    let to = match state.kept("used-in", &file, Some(super::USED_IN_MS)) {
        Some(v) => v,
        None => match once_more(&state, session, |s| async { let s = s; supabase::refs_to(&state.http, &s, &file.file_id).await }).await {
            Ok(v) => {
                state.keep("used-in", &file, &head, &v);
                v
            }
            Err(e) => return supa_error(e),
        },
    };
    let of = match (&file.latest_version_id, state.kept("uses", &file, None)) {
        (_, Some(v)) => v,
        (Some(id), None) => match supabase::refs_of(&state.http, &state.session().unwrap_or(was), id).await {
            Ok(v) => {
                state.keep("uses", &file, &head, &v);
                v
            }
            Err(e) => return supa_error(e),
        },
        (None, None) => serde_json::Value::Null,
    };
    let heads: std::collections::HashSet<&str> =
        to.as_array().into_iter().flatten().filter_map(|r| r.get("parent_version_id")?.as_str()).collect();
    let kids: std::collections::HashSet<&str> =
        of.as_array().into_iter().flatten().filter_map(|r| r.get("child_file_id")?.as_str()).collect();
    let inner = state.read();
    let root = inner.snapshot.vault_root.clone().unwrap_or_default();
    // A check-in that could not tie a path to a file kept the path, which is often of
    // somebody else's computer: what it meant is in the vault more often than not.
    let mut kids = kids;
    let mut lost: Vec<String> = Vec::new();
    let hints: Vec<&str> = of
        .as_array()
        .into_iter()
        .flatten()
        .filter(|r| r.get("child_file_id").map(|c| c.is_null()).unwrap_or(true))
        .filter_map(|r| r.get("child_path_hint")?.as_str())
        .collect();
    if !hints.is_empty() {
        let places = Places::of(&inner.snapshot.files, &root);
        for h in hints {
            match places.meant(h) {
                Meant::Place(f) => {
                    kids.insert(f.file_id.as_str());
                }
                _ => lost.push(h.rsplit(['/', '\\']).next().unwrap_or(h).to_string()),
            }
        }
    }
    lost.sort();
    lost.dedup();
    // Only a file's newest version counts as using it.
    let list = |pick: &dyn Fn(&super::SnapshotFile) -> bool| -> Vec<serde_json::Value> {
        let mut v: Vec<&super::SnapshotFile> = inner.snapshot.files.iter().filter(|f| pick(f)).collect();
        v.sort_by_key(|f| f.name.to_ascii_lowercase());
        v.into_iter().take(60).map(|f| item(f, &root)).collect()
    };
    let used_in = list(&|f| f.latest_version_id.as_deref().is_some_and(|v| heads.contains(v)));
    let uses = list(&|f| kids.contains(f.file_id.as_str()));
    let related: Vec<serde_json::Value> = same_name(&inner.snapshot.files, &file).into_iter().take(5).map(|f| item(f, &root)).collect();
    Json(json!({ "usedIn": used_in, "uses": uses, "lost": lost, "related": related })).into_response()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CopyBody {
    path: String,
    version_num: i64,
}

/// `POST /version-copy {path, versionNum}`: an older version as a read-only copy
/// outside the vaults. The working copy is never touched, and where it goes is
/// decided here (see `copy_dest`).
async fn version_copy(State(state): State<Arc<BridgeState>>, Json(body): Json<CopyBody>) -> Response {
    finish(version_copy_work(state, body)).await
}

async fn version_copy_work(state: Arc<BridgeState>, body: CopyBody) -> Response {
    let Some(file) = state.file_by_path(&body.path) else {
        return not_tracked(&body.path);
    };
    let Some(session) = state.session() else {
        return no_session();
    };
    let row = match once_more(&state, session, |s| async { let s = s; supabase::version_by_num(&state.http, &s, &file.file_id, body.version_num).await }).await {
        Ok(Some(r)) => r,
        Ok(None) => return (StatusCode::NOT_FOUND, Json(json!({ "error": "there is no such version" }))).into_response(),
        Err(e) => return supa_error(e),
    };
    let Some(sha) = row.get("sha256").and_then(|s| s.as_str()).filter(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit())) else {
        return (StatusCode::BAD_GATEWAY, Json(json!({ "error": "that version cannot be read" }))).into_response();
    };
    let dest = super::copy_dest(&std::env::temp_dir().join("Helios versions"), &file.name, body.version_num, sha);
    let path = dest.to_string_lossy().to_string();
    // Read before and still what it was: nothing to fetch.
    let have = crate::commands::scan_folder::file_sha256(path.clone()).await.map(|h| h.eq_ignore_ascii_case(sha)).unwrap_or(false);
    if !have {
        let payload = json!({ "op": "versionCopy", "sha": sha, "destPath": path });
        if let Err(reason) = run_op(&state, payload, "the download did not complete").await {
            return (StatusCode::BAD_GATEWAY, Json(json!({ "error": reason }))).into_response();
        }
    }
    // A copy to look at: not to be mistaken for the file itself.
    let _ = mark_readonly(&path, true).await;
    Json(json!({ "ok": true, "path": path })).into_response()
}

/// `POST /show {path}`: the Helios window, at this file.
async fn show(State(state): State<Arc<BridgeState>>, Json(body): Json<PathBody>) -> Response {
    let Some(file) = state.file_by_path(&body.path) else {
        return not_tracked(&body.path);
    };
    let Some(app) = state.app_handle() else {
        return (StatusCode::SERVICE_UNAVAILABLE, Json(json!({ "error": "Helios is still starting" }))).into_response();
    };
    crate::show_main(app);
    let _ = state.emit("bridge://show", &json!({ "fileId": file.file_id, "vaultId": file.vault_id }));
    Json(json!({ "ok": true })).into_response()
}

/// `POST /status-batch {paths:[…]}` — resolve many paths at once, snapshot-only
/// (no per-file version lookup) so it stays fast for a big assembly's component
/// tree. Each item mirrors `/status` minus `latest`.
async fn status_batch(State(state): State<Arc<BridgeState>>, Json(body): Json<BatchBody>) -> Response {
    let items: Vec<serde_json::Value> = body
        .paths
        .iter()
        .map(|p| match state.file_by_path(p) {
            // Nothing is known of it, which is not "not in the vault".
            None if state.unread(p) => json!({ "path": p, "unread": true }),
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
    state.set_sw_year(body.year);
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
    if state.unread(&path) {
        return vault_not_read();
    }
    if state.file_by_path(&path).is_some() {
        return (StatusCode::CONFLICT, Json(json!({ "error": "already in the vault" }))).into_response();
    }
    let Some(_busy) = state.claim(&super::norm_path(&path), "add", path.rsplit(['/', '\\']).next().unwrap_or(&path), &path) else {
        return busy(path.rsplit(['/', '\\']).next().unwrap_or(&path));
    };
    let payload = json!({ "op": "add", "path": path });
    match forward(&state, payload).await {
        Ok(v) if op_ok(&v) => Json(json!({ "ok": true, "result": v })).into_response(),
        Ok(v) => op_failed(&v, "add to vault failed"),
        Err(e) => op_err(e),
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
    let Some(_busy) = state.claim(&file.file_id, "checkin", &file.name, &body.path) else {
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
                mark_and_flip(&state, &body.path, true, "checkin", false).await;
            }
            Json(json!({ "ok": true, "fileId": file.file_id, "result": v })).into_response()
        }
        Ok(v) => op_failed(&v, "check-in failed"),
        Err(e) => op_err(e),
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
    match stat(&body.path).await {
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
    let Some(_busy) = state.claim(&file.file_id, "get", &file.name, &body.path) else {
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
                if let Err(e) = mark_readonly(&body.path, true).await {
                    eprintln!("bridge: read-only=true failed: {e}");
                }
            }
            Json(json!({ "ok": true, "result": v })).into_response()
        }
        Ok(v) => op_failed(&v, "get-latest failed"),
        Err(e) => op_err(e),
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
/// upload/download), as long as the UI says it is at it (see `ops`).
async fn forward(state: &Arc<BridgeState>, mut payload: serde_json::Value) -> Result<serde_json::Value, OpErr> {
    state.ops.until_ready(ops::READY_GRACE).await?;
    let (id, rx) = state.ops.register();
    payload["id"] = json!(id);
    if let Err(e) = state.emit("bridge://op", &payload) {
        state.ops.forget(&id);
        return Err(OpErr { status: StatusCode::SERVICE_UNAVAILABLE, code: "ui_not_ready", message: e });
    }
    let quiet = QUIET.try_with(|q| q.clone()).ok();
    state.ops.reply(&id, rx, ops::SILENCE, ops::FOREVER, quiet.as_deref()).await
}

/// A look at something the UI keeps: no answer soon is no answer.
async fn forward_within(
    state: &Arc<BridgeState>,
    mut payload: serde_json::Value,
    wait: std::time::Duration,
) -> Result<serde_json::Value, OpErr> {
    state.ops.until_ready(ops::READY_GRACE).await?;
    let (id, rx) = state.ops.register();
    payload["id"] = json!(id);
    if let Err(e) = state.emit("bridge://op", &payload) {
        state.ops.forget(&id);
        return Err(OpErr { status: StatusCode::SERVICE_UNAVAILABLE, code: "ui_not_ready", message: e });
    }
    state.ops.reply(&id, rx, wait, wait, None).await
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

fn vault_not_read() -> Response {
    (
        StatusCode::SERVICE_UNAVAILABLE,
        Json(json!({ "error": "Helios could not read this vault yet. It tries again by itself.", "code": "vault_not_read" })),
    )
        .into_response()
}

fn no_session() -> Response {
    (
        StatusCode::CONFLICT,
        Json(json!({ "error": "Helios has no signed-in session; open Helios and sign in", "code": "no_session" })),
    )
        .into_response()
}

/// Relay a Supabase failure to the add-in. Never its bare 401 or 403: from this port
/// those say that the caller's own token is wrong. A write that was sent and not answered
/// is not known to have failed.
fn supa_error(e: supabase::SupaError) -> Response {
    let (status, code, message) = supa_words(&e);
    (status, Json(json!({ "error": message, "code": code }))).into_response()
}

fn supa_words(e: &supabase::SupaError) -> (StatusCode, Option<&'static str>, String) {
    if e.unanswered {
        return (StatusCode::BAD_GATEWAY, Some("unknown"), format!("The server did not answer ({}). It may or may not have gone through.", e.message));
    }
    match e.status {
        401 => (StatusCode::CONFLICT, Some("sign_in_ran_out"), "Your sign in ran out. Open Helios and sign in again.".into()),
        403 => (StatusCode::CONFLICT, Some("denied"), e.message.clone()),
        s => (StatusCode::from_u16(s).unwrap_or(StatusCode::BAD_GATEWAY), None, e.message.clone()),
    }
}

#[cfg(all(test, feature = "bridge-e2e"))]
#[path = "e2e.rs"]
mod e2e;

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
    fn says_what_a_copy_is_without_calling_work_an_older_version() {
        let diff = |readonly| LocalCopy::Differs { readonly };
        assert_eq!(here_of(&LocalCopy::Missing, false, None, 5), Some(Here::NotHere));
        assert_eq!(here_of(&LocalCopy::Newest, false, None, 5), Some(Here::Current));
        assert_eq!(here_of(&diff(true), false, Some(3), 5), Some(Here::Behind));
        assert_eq!(here_of(&diff(false), false, Some(3), 5), Some(Here::Behind));
        // Mine and put back on purpose, or bytes that are no version at all.
        assert_eq!(here_of(&diff(false), true, Some(3), 5), Some(Here::Edited));
        assert_eq!(here_of(&diff(true), false, None, 5), Some(Here::Edited));
        assert_eq!(here_of(&LocalCopy::Unreadable("x".into()), false, None, 5), None);
    }

    fn snap() -> Vec<super::super::SnapshotFile> {
        let f = |path: &str, lock: Option<bool>| super::super::SnapshotFile {
            file_id: path.into(),
            local_path: path.into(),
            name: path.rsplit('/').next().unwrap().into(),
            lock: lock.map(|by_me| super::super::LockInfo { user_id: "u".into(), by_me, ..Default::default() }),
            ..Default::default()
        };
        vec![
            f("C:/V/CAR1/Chassis/Frame.SLDASM", Some(true)),
            f("C:/V/CAR1/Chassis/Tabs/Tab.SLDPRT", Some(false)),
            f("C:/V/CAR1/Chassis2/Odd.SLDPRT", None),
            f("C:/V/CAR1/Readme.txt", None),
            f("C:/V/CAR0/Old.SLDPRT", None),
        ]
    }

    #[test]
    fn lists_one_folder() {
        let files = snap();
        let names = |dir: &str| {
            let (d, f) = list_dir(&files, "C:\\V\\", dir);
            (d.keys().cloned().collect::<Vec<_>>(), f.iter().map(|x| x.name.clone()).collect::<Vec<_>>())
        };
        assert_eq!(names(""), (vec!["CAR0".to_string(), "CAR1".into()], vec![]));
        assert_eq!(names("car1"), (vec!["Chassis".to_string(), "Chassis2".into()], vec!["Readme.txt".to_string()]));
        assert_eq!(names("CAR1/Chassis"), (vec!["Tabs".to_string()], vec!["Frame.SLDASM".to_string()]));
        let (d, _) = list_dir(&files, "C:/V", "CAR1");
        assert_eq!((d["Chassis"].files, d["Chassis"].mine, d["Chassis"].others), (2, 1, 1));
    }

    #[test]
    fn a_path_of_another_computer_is_read_for_what_it_meant() {
        let f = |path: &str| super::super::SnapshotFile {
            file_id: path.into(),
            local_path: path.into(),
            name: path.rsplit('/').next().unwrap().into(),
            ..Default::default()
        };
        let files = vec![
            f("D:/Helios/CAR1/Chassis/Tabs/Tab.SLDPRT"),
            f("D:/Helios/CAR1/Chassis/CAR1/Odd.SLDPRT"),
            f("D:/Helios/CAR1/Brakes/Bolt.SLDPRT"),
            f("D:/Helios/CAR2/Brakes/Bolt.SLDPRT"),
            f("D:/Helios/CAR2/Hubs/Hub.SLDPRT"),
        ];
        let p = Places::of(&files, "D:\\Helios\\");
        let meant = |s: &str| match p.meant(s) {
            Meant::Place(f) => format!("place {}", f.local_path),
            Meant::Name(f) => format!("name {}", f.local_path),
            Meant::Many(n) => format!("many {n}"),
            Meant::None => "none".into(),
        };
        // Somebody else's disk, an older tool, another case, another drive.
        assert_eq!(meant(r"C:\Users\x\Desktop\OldTool\car1\Chassis\Tabs\TAB.sldprt"), "place D:/Helios/CAR1/Chassis/Tabs/Tab.SLDPRT");
        assert_eq!(meant(r"Z:\CAR1\Chassis\CAR1\Odd.SLDPRT"), "place D:/Helios/CAR1/Chassis/CAR1/Odd.SLDPRT");
        // The longest tail: not the second folder of that name.
        assert_eq!(meant("C:/CAR1/CAR1/Chassis/Tabs/Tab.SLDPRT"), "place D:/Helios/CAR1/Chassis/Tabs/Tab.SLDPRT");
        // Only the name is left: a guess, and no guess when there are two.
        assert_eq!(meant(r"C:\Users\x\Downloads\Hub.SLDPRT"), "name D:/Helios/CAR2/Hubs/Hub.SLDPRT");
        assert_eq!(meant(r"C:\Users\x\Downloads\Bolt.SLDPRT"), "many 2");
        assert_eq!(meant(r"C:\CAR1\Moved\Tab.SLDPRT"), "name D:/Helios/CAR1/Chassis/Tabs/Tab.SLDPRT");
        assert_eq!(meant(r"C:\x\Gone.SLDPRT"), "none");
        assert_eq!(meant(""), "none");
    }

    #[test]
    fn an_author_is_named_or_said_to_be_unknown_never_blank() {
        let mut people = std::collections::HashMap::new();
        assert_eq!(author_name(&people, Some("a")), None, "the names are still on their way");
        people.insert("a".to_string(), "Ann Lee".to_string());
        assert_eq!(author_name(&people, Some("a")).as_deref(), Some("Ann Lee"));
        assert_eq!(author_name(&people, Some("left")).as_deref(), Some("Unknown member"));
        assert_eq!(author_name(&people, None).as_deref(), Some("Unknown member"));
    }

    #[test]
    fn the_drawing_of_a_part_is_the_nearest_of_its_name() {
        let f = |path: &str, vault: &str| super::super::SnapshotFile {
            file_id: path.into(),
            local_path: path.into(),
            name: path.rsplit('/').next().unwrap().into(),
            vault_name: Some(vault.into()),
            ..Default::default()
        };
        let files = vec![
            f("C:/V/A/Drawings/Tab.SLDDRW", "A"),
            f("C:/V/A/Parts/Tab.sldprt", "A"),
            f("C:/V/A/Parts/tab.SLDDRW", "A"),
            f("C:/V/B/Parts/Tab.SLDDRW", "B"),
            f("C:/V/A/Parts/Tab2.SLDDRW", "A"),
        ];
        let names = |i: usize| same_name(&files, &files[i]).into_iter().map(|x| x.local_path.clone()).collect::<Vec<_>>();
        assert_eq!(names(1), vec!["C:/V/A/Parts/tab.SLDDRW", "C:/V/A/Drawings/Tab.SLDDRW"]);
        assert_eq!(names(2), vec!["C:/V/A/Parts/Tab.sldprt"]);
    }

    #[test]
    fn search_puts_names_before_folders() {
        let files = snap();
        let hits = |q: &str| search_files(&files, "C:/V", q).1.iter().map(|f| f.name.clone()).collect::<Vec<_>>();
        assert_eq!(hits("tab"), vec!["Tab.SLDPRT"]);
        assert_eq!(hits("chassis sldprt"), vec!["Odd.SLDPRT", "Tab.SLDPRT"]);
        assert!(hits("  ").is_empty());
        assert_eq!(rel_of("C:/Vault2/x", "C:/Vault"), "C:/Vault2/x");
    }

    #[test]
    fn reads_the_newest_version_row() {
        let row = json!({ "id": "v8", "version_num": 8, "sha256": "abc", "revision": null });
        assert_eq!(newest_of(&row), Some(Newest { id: "v8".into(), num: 8, sha256: "abc".into() }));
        // A file without a version answers Null.
        assert_eq!(newest_of(&serde_json::Value::Null), None);
    }

    #[test]
    fn a_refused_token_is_renewed_once_and_never_relayed_as_one_of_ours() {
        use std::sync::atomic::AtomicUsize;
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let who = |t: &str| super::super::Session { supabase_url: String::new(), anon_key: String::new(), access_token: t.into(), user_id: "u".into(), display_name: None, email: None };
        rt.block_on(async {
            let asked = AtomicUsize::new(0);
            let read = |s: super::super::Session| {
                asked.fetch_add(1, Ordering::SeqCst);
                async move { if s.access_token == "new" { Ok(7) } else { Err(supabase::SupaError::plain(401, "JWT expired")) } }
            };
            assert_eq!(again_when_renewed(who("old"), read, async { Some(who("new")) }).await.ok(), Some(7));
            assert_eq!(asked.load(Ordering::SeqCst), 2);
            let e = again_when_renewed(who("old"), read, async { None }).await.unwrap_err();
            assert_eq!(asked.load(Ordering::SeqCst), 3, "not asked again with the same one");
            let (status, code, said) = supa_words(&e);
            assert_eq!((status, code), (StatusCode::CONFLICT, Some("sign_in_ran_out")));
            assert!(said.contains("sign in ran out"), "{said}");
            // Another refusal is no reason to renew.
            let no = |_: super::super::Session| async { Err::<i32, _>(supabase::SupaError::plain(403, "row level security")) };
            let e = again_when_renewed(who("old"), no, async { panic!("renewed") }).await.unwrap_err();
            assert_eq!(supa_words(&e).0, StatusCode::CONFLICT);
        });
        // Sent and not answered.
        let e = supabase::SupaError { unanswered: true, ..supabase::SupaError::plain(502, "timed out") };
        assert_eq!(supa_words(&e).1, Some("unknown"));
    }

    #[test]
    fn who_waits_is_told_of_silence_and_the_work_goes_on() {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        rt.block_on(async {
            let quiet = Arc::new(tokio::sync::Notify::new());
            let (go, wait) = tokio::sync::oneshot::channel::<()>();
            let after = Arc::new(AtomicBool::new(false));
            let (a, q) = (after.clone(), quiet.clone());
            let r = finish_within(quiet, async move {
                q.notify_one();
                let _ = wait.await;
                // What follows a check-in: the lock, the version, the read-only mark.
                a.store(true, Ordering::SeqCst);
                StatusCode::OK.into_response()
            })
            .await;
            assert_eq!(r.status(), StatusCode::GATEWAY_TIMEOUT);
            let body = axum::body::to_bytes(r.into_body(), 9_999).await.unwrap();
            assert_eq!(serde_json::from_slice::<serde_json::Value>(&body).unwrap()["code"], "unknown");
            assert!(!after.load(Ordering::SeqCst));
            go.send(()).unwrap();
            for _ in 0..500 {
                if after.load(Ordering::SeqCst) {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
            assert!(after.load(Ordering::SeqCst), "the late reply was followed up");
        });
    }
}
