//! Minimal Supabase (PostgREST) client for the bridge's native metadata ops.
//!
//! These mirror the frontend hooks exactly so behavior is identical whether an
//! action comes from the Helios UI or the SOLIDWORKS add-in:
//!   - `versions` ← `useVersions`  (`GET versions?file_id=eq.&order=version_num.desc`)
//!   - `acquire_lock` ← `useAcquireLock`  (`INSERT locks {file_id, user_id}`)
//!
//! The Vault uses the `pdm` Postgres schema, so reads send `Accept-Profile: pdm`
//! and writes send `Content-Profile: pdm` (PostgREST schema selection). Calls are
//! made as the signed-in user: the anon key as `apikey`, the user's JWT as the
//! bearer — so row-level security applies exactly as it does in the app.

use reqwest::header::{HeaderMap, HeaderValue, ACCEPT, AUTHORIZATION, CONTENT_TYPE};
use serde_json::{json, Value};

use super::Session;

/// Error from a Supabase call: an HTTP-ish status to relay to the add-in plus a
/// message. Kept simple — the add-in surfaces the message to the user.
pub struct SupaError {
    pub status: u16,
    pub message: String,
    /// A write that was sent and not answered: it may have gone through.
    pub unanswered: bool,
}

impl SupaError {
    fn new(status: u16, message: impl Into<String>) -> Self {
        Self { status, message: message.into(), unanswered: false }
    }

    /// Nobody heard the request when it could not even connect.
    fn unanswered(what: &str, e: &reqwest::Error) -> Self {
        Self { status: 502, message: format!("{what}: {e}"), unanswered: !e.is_connect() && !e.is_builder() }
    }

    #[cfg(test)]
    pub fn plain(status: u16, message: &str) -> Self {
        Self::new(status, message)
    }
}

type SupaResult = Result<Value, SupaError>;

/// Common headers for an authenticated PostgREST request as the signed-in user.
fn base_headers(s: &Session) -> Result<HeaderMap, SupaError> {
    let mut h = HeaderMap::new();
    let bearer = format!("Bearer {}", s.access_token);
    let mut insert = |k: reqwest::header::HeaderName, v: &str| -> Result<(), SupaError> {
        let hv = HeaderValue::from_str(v)
            .map_err(|e| SupaError::new(500, format!("bad header value: {e}")))?;
        h.insert(k, hv);
        Ok(())
    };
    insert(reqwest::header::HeaderName::from_static("apikey"), &s.anon_key)?;
    insert(AUTHORIZATION, &bearer)?;
    insert(CONTENT_TYPE, "application/json")?;
    Ok(h)
}

/// `GET /rest/v1/versions?file_id=eq.<id>&order=version_num.desc` — full version
/// history for a file, newest first. Mirrors `useVersions`.
pub async fn get_versions(
    http: &reqwest::Client,
    s: &Session,
    file_id: &str,
) -> SupaResult {
    let url = format!("{}/rest/v1/versions", s.supabase_url.trim_end_matches('/'));
    let mut headers = base_headers(s)?;
    // Read path: select from the `pdm` schema.
    headers.insert(
        reqwest::header::HeaderName::from_static("accept-profile"),
        HeaderValue::from_static("pdm"),
    );
    headers.insert(ACCEPT, HeaderValue::from_static("application/json"));

    let resp = http
        .get(&url)
        .headers(headers)
        .query(&[
            ("file_id", format!("eq.{file_id}")),
            ("order", "version_num.desc".to_string()),
            // Named: a row also has the data card, which is large and not shown there.
            ("select", "id,file_id,version_num,sha256,revision,author_id,comment,created_at,size_bytes".to_string()),
        ])
        .send()
        .await
        .map_err(|e| SupaError::new(502, format!("versions request failed: {e}")))?;

    parse_json(resp).await
}

/// `GET /rest/v1/versions?file_id=eq.<id>&order=version_num.desc&limit=1`: the
/// newest version of a file as the server has it now, or Null when it has none.
/// Asked by file, not by the pushed `latest_version_id`: that pointer is as old
/// as the last full pull of the file list, so Get Latest could fetch the version
/// before the newest one and call it the latest.
pub async fn get_newest_version(
    http: &reqwest::Client,
    s: &Session,
    file_id: &str,
) -> SupaResult {
    let url = format!("{}/rest/v1/versions", s.supabase_url.trim_end_matches('/'));
    let mut headers = base_headers(s)?;
    headers.insert(
        reqwest::header::HeaderName::from_static("accept-profile"),
        HeaderValue::from_static("pdm"),
    );
    headers.insert(ACCEPT, HeaderValue::from_static("application/json"));

    let resp = http
        .get(&url)
        .headers(headers)
        .query(&[
            ("file_id", format!("eq.{file_id}")),
            ("order", "version_num.desc".to_string()),
            ("select", "id,version_num,sha256,revision,author_id,comment,created_at,size_bytes".to_string()),
            ("limit", "1".to_string()),
        ])
        .send()
        .await
        .map_err(|e| SupaError::new(502, format!("version request failed: {e}")))?;

    match parse_json(resp).await {
        Ok(Value::Array(mut rows)) if !rows.is_empty() => Ok(rows.remove(0)),
        Ok(_) => Ok(Value::Null),
        Err(e) => Err(e),
    }
}

/// Version rows by id. Rows do not change once written.
pub async fn versions_by_ids(http: &reqwest::Client, s: &Session, ids: &[String]) -> SupaResult {
    get_version_rows(http, s, &[
        ("id", format!("in.({})", ids.join(","))),
        ("select", "id,file_id,version_num,sha256,created_at".to_string()),
    ])
    .await
}

/// The number of the version of this file that is exactly these bytes.
pub async fn version_num_of(http: &reqwest::Client, s: &Session, file_id: &str, sha: &str) -> Result<Option<i64>, SupaError> {
    let rows = get_version_rows(http, s, &[
        ("file_id", format!("eq.{file_id}")),
        ("sha256", format!("eq.{sha}")),
        ("select", "version_num".to_string()),
        ("order", "version_num.desc".to_string()),
        ("limit", "1".to_string()),
    ])
    .await?;
    Ok(rows.as_array().and_then(|r| r.first()).and_then(|r| r.get("version_num")).and_then(|n| n.as_i64()))
}

/// The newest check-ins the person can see, in every vault.
pub async fn recent_versions(http: &reqwest::Client, s: &Session) -> SupaResult {
    get_version_rows(http, s, &[
        ("select", "id,file_id,version_num,author_id,comment,created_at".to_string()),
        ("order", "created_at.desc".to_string()),
        ("limit", "80".to_string()),
    ])
    .await
}

/// One version of a file by its number.
pub async fn version_by_num(http: &reqwest::Client, s: &Session, file_id: &str, num: i64) -> Result<Option<Value>, SupaError> {
    let rows = get_version_rows(http, s, &[
        ("file_id", format!("eq.{file_id}")),
        ("version_num", format!("eq.{num}")),
        ("select", "id,version_num,sha256".to_string()),
        ("limit", "1".to_string()),
    ])
    .await?;
    Ok(rows.as_array().and_then(|r| r.first()).cloned())
}

/// What a version refers to (`pdm.refs`).
pub async fn refs_of(http: &reqwest::Client, s: &Session, version_id: &str) -> SupaResult {
    get_rows(http, s, "refs", &[
        ("parent_version_id", format!("eq.{version_id}")),
        ("select", "child_path_hint,child_file_id".to_string()),
        ("limit", "1000".to_string()),
    ])
    .await
}

/// The versions that refer to a file. Not which are still a file's newest, which is all
/// that counts: the caller knows those.
pub async fn refs_to(http: &reqwest::Client, s: &Session, file_id: &str) -> SupaResult {
    get_rows(http, s, "refs", &[
        ("child_file_id", format!("eq.{file_id}")),
        ("select", "parent_version_id".to_string()),
        ("limit", "1000".to_string()),
    ])
    .await
}

async fn get_version_rows(http: &reqwest::Client, s: &Session, query: &[(&str, String)]) -> SupaResult {
    get_rows(http, s, "versions", query).await
}

async fn get_rows(http: &reqwest::Client, s: &Session, table: &str, query: &[(&str, String)]) -> SupaResult {
    let url = format!("{}/rest/v1/{table}", s.supabase_url.trim_end_matches('/'));
    let mut headers = base_headers(s)?;
    headers.insert(
        reqwest::header::HeaderName::from_static("accept-profile"),
        HeaderValue::from_static("pdm"),
    );
    headers.insert(ACCEPT, HeaderValue::from_static("application/json"));
    let resp = http
        .get(&url)
        .headers(headers)
        .query(query)
        .send()
        .await
        .map_err(|e| SupaError::new(502, format!("version request failed: {e}")))?;
    parse_json(resp).await
}

/// `INSERT locks {file_id, user_id}` returning the created row — check-out.
/// Mirrors `useAcquireLock`. A 409 (unique violation) means the file is already
/// checked out; the add-in surfaces that to the user.
pub async fn acquire_lock(
    http: &reqwest::Client,
    s: &Session,
    file_id: &str,
) -> SupaResult {
    let url = format!("{}/rest/v1/locks", s.supabase_url.trim_end_matches('/'));
    let mut headers = base_headers(s)?;
    // Write path: target the `pdm` schema, and ask for the inserted row back.
    headers.insert(
        reqwest::header::HeaderName::from_static("content-profile"),
        HeaderValue::from_static("pdm"),
    );
    headers.insert(
        reqwest::header::HeaderName::from_static("prefer"),
        HeaderValue::from_static("return=representation"),
    );

    let body = json!({ "file_id": file_id, "user_id": s.user_id });
    let resp = http
        .post(&url)
        .headers(headers)
        .json(&body)
        .send()
        .await
        .map_err(|e| SupaError::unanswered("checkout request failed", &e))?;

    // PostgREST returns the inserted rows as an array; unwrap to the single row.
    match parse_json(resp).await {
        Ok(Value::Array(mut rows)) if !rows.is_empty() => Ok(rows.remove(0)),
        Ok(other) => Ok(other),
        Err(e) => Err(e),
    }
}

/// `POST /rest/v1/rpc/pdm_cancel_checkout {p_file_id}` — release the caller's
/// own lock WITHOUT checking in (no new version): the undo of a check-out.
/// Mirrors the in-app `useReleaseLock`. The RPC raises if the caller doesn't
/// hold the lock; that message is surfaced to the add-in.
pub async fn cancel_checkout(
    http: &reqwest::Client,
    s: &Session,
    file_id: &str,
) -> SupaResult {
    let url = format!("{}/rest/v1/rpc/pdm_cancel_checkout", s.supabase_url.trim_end_matches('/'));
    let mut headers = base_headers(s)?;
    // RPC POST: select the `pdm` schema for the function.
    headers.insert(
        reqwest::header::HeaderName::from_static("content-profile"),
        HeaderValue::from_static("pdm"),
    );

    let body = json!({ "p_file_id": file_id });
    let resp = http
        .post(&url)
        .headers(headers)
        .json(&body)
        .send()
        .await
        .map_err(|e| SupaError::unanswered("cancel-checkout request failed", &e))?;

    // The function returns void (empty body on success) — parse_json maps that to
    // Value::Null, which the caller treats as success.
    parse_json(resp).await
}

/// Turn a PostgREST response into JSON, mapping non-2xx into a `SupaError` that
/// carries the upstream status + body so the add-in can show a real message.
async fn parse_json(resp: reqwest::Response) -> SupaResult {
    let status = resp.status();
    let text = resp.text().await.unwrap_or_default();
    if status.is_success() {
        if text.is_empty() {
            return Ok(Value::Null);
        }
        serde_json::from_str(&text)
            .map_err(|e| SupaError::new(502, format!("bad JSON from Supabase: {e}")))
    } else {
        // Surface PostgREST's own message when present, else the raw body.
        let msg = serde_json::from_str::<Value>(&text)
            .ok()
            .and_then(|v| {
                v.get("message")
                    .or_else(|| v.get("error"))
                    .and_then(|m| m.as_str())
                    .map(str::to_string)
            })
            .unwrap_or(text);
        Err(SupaError::new(status.as_u16(), msg))
    }
}
