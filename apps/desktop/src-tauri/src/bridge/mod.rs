//! Localhost bridge for the Helios SOLIDWORKS add-in.
//!
//! The add-in is a thin SOLIDWORKS-side client; the real auth/vault logic lives
//! in this desktop app. The bridge exposes a small `127.0.0.1` HTTP API the
//! add-in calls, so check-in/out / get-latest / versions / lock status all run
//! through the one signed-in Helios session instead of duplicating auth in C#.
//!
//! Architecture (see `solidworks-addin/HANDOFF.md`):
//!   - **Metadata ops** (status / versions / checkout) are served natively here
//!     in Rust via Supabase REST, so they answer even while Helios sits
//!     minimized in the tray.
//!   - **Blob ops** (check-in / get-latest) are forwarded to the running UI,
//!     which already has the tested gzip / sha256-verify / atomic-write code —
//!     no risky re-implementation. (Wired in a later commit.)
//!
//! The frontend feeds this module two things over Tauri IPC: the current
//! Supabase session (`bridge_set_session`, refreshed on every auth change) and a
//! snapshot of the vault (`bridge_set_snapshot`) so path↔file_id resolution and
//! lock/version reads don't need to wake the webview.

mod discovery;
mod ops;
mod server;
mod supabase;

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock, RwLock, RwLockReadGuard, RwLockWriteGuard};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager, State};

/// The current Supabase session, pushed from the frontend. Holds everything the
/// Rust side needs to make authenticated REST calls as the signed-in user.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub supabase_url: String,
    pub anon_key: String,
    pub access_token: String,
    /// The signed-in user's id (auth.uid). Needed to insert lock rows on
    /// check-out, matching the frontend's `useAcquireLock`.
    pub user_id: String,
    /// Display name + email, surfaced by the add-in so it's obvious who's
    /// connected. Optional — older frontends may not send them.
    #[serde(default)]
    pub display_name: Option<String>,
    #[serde(default)]
    pub email: Option<String>,
}

/// Latest-version facts for a file, enough to answer `/status` without a round
/// trip (the frontend already loaded these).
#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LatestVersion {
    pub version_num: i64,
    pub sha256: String,
    pub revision: Option<i64>,
}

/// Who holds the lock on a file (if anyone), from the frontend's `useLocks`.
#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LockInfo {
    pub user_id: String,
    /// True when the lock belongs to the currently signed-in user.
    pub by_me: bool,
    /// The holder as people know them, and since when (ISO). Shown only: what
    /// acts on a lock goes by `user_id`. Absent from an older frontend.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub since: Option<String>,
}

/// One vault file as the add-in sees it: its vault id, its resolved local path
/// (so `/status?path=` is a reverse lookup), and its latest/lock state.
#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotFile {
    pub file_id: String,
    /// Absolute local working-copy path (any separator; matched normalized).
    pub local_path: String,
    pub name: String,
    /// Which vault this file belongs to (Helios is multi-vault — a file open in
    /// SOLIDWORKS could be from any vault the user has).
    #[serde(default)]
    pub vault_name: Option<String>,
    #[serde(default)]
    pub vault_id: Option<String>,
    /// Helios does not download it by itself (for everyone or on this computer).
    #[serde(default)]
    pub left_out: bool,
    /// The file's latest-version id. The snapshot stays lean (no per-version
    /// rows); `/status` resolves version/sha from this on demand.
    #[serde(default)]
    pub latest_version_id: Option<String>,
    #[serde(default)]
    pub latest: Option<LatestVersion>,
    pub lock: Option<LockInfo>,
}

/// A point-in-time view of the vault the frontend pushes whenever it changes.
#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    /// The local vault root, or `None` if the user hasn't picked a working
    /// folder yet.
    pub vault_root: Option<String>,
    pub files: Vec<SnapshotFile>,
    /// Whose list this is, once their files AND locks were read. Until that is the
    /// person signed in, nothing is answered from it: "not in the vault" said from an
    /// empty list is wrong.
    #[serde(default)]
    pub user_id: Option<String>,
    /// Folders (under the root) of vaults that could not be read: nothing is known of what is in them.
    #[serde(default)]
    pub unread: Vec<String>,
}

/// A document SOLIDWORKS holds in memory.
#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SwDoc {
    pub path: String,
    /// It has changes that are not on disk.
    #[serde(default)]
    pub dirty: bool,
    #[serde(default)]
    pub read_only: bool,
    /// False: loaded behind another document, with no window of its own.
    #[serde(default)]
    pub visible: bool,
}

/// What the task pane shows and no vault row says: how Helios looks, and who is who.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UiInfo {
    /// "dark" or "light".
    #[serde(default)]
    pub theme: Option<String>,
    /// User id to name.
    #[serde(default)]
    pub people: HashMap<String, String>,
    /// Name to the colour of their face in Helios (`#8A4B3C`).
    #[serde(default)]
    pub faces: HashMap<String, String>,
    /// Whether Helios's last look at the server was answered. None: no look yet.
    #[serde(default)]
    pub server_ok: Option<bool>,
    /// Vaults Helios keeps up to date by itself here: vault id to on or off.
    #[serde(default)]
    pub auto_sync: HashMap<String, bool>,
    /// A sync pass under way.
    #[serde(default)]
    pub sync: Option<SyncNow>,
    /// Files of `updates_for` that are older here, as the open Vault says it.
    #[serde(default)]
    pub updates: Vec<String>,
    /// The vault that is about. None: no Vault is open, so nothing is known.
    #[serde(default)]
    pub updates_for: Option<String>,
    /// No Helios folder is chosen, so there will be no file list.
    #[serde(default)]
    pub no_folder: bool,
    /// The Helios folder: all that is ever handed out of this computer is in it.
    #[serde(default)]
    pub root: Option<String>,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SyncNow {
    #[serde(default)]
    pub done: u64,
    #[serde(default)]
    pub total: u64,
}

#[derive(Deserialize)]
pub(crate) struct SwDocsBody {
    pub docs: Vec<SwDoc>,
    /// The year of the SOLIDWORKS that runs. An older add-in does not say.
    #[serde(default)]
    pub year: Option<u32>,
}

/// The add-in reports every 8 s; three missed reports and it is gone.
const SW_DOCS_STALE_MS: u64 = 25_000;
const SW_DOCS_MAX: usize = 1000;

/// The last report is too old to count.
fn sw_docs_stale(at: u64, now: u64) -> bool {
    now.saturating_sub(at) > SW_DOCS_STALE_MS
}

/// Something else than before, or the same again after a silence.
fn sw_docs_news(was: &(Vec<SwDoc>, u64), docs: &[SwDoc], now: u64) -> bool {
    was.0 != docs || sw_docs_stale(was.1, now)
}

/// Bounded, and in an order of its own, so the same set compares equal.
pub(crate) fn clean_sw_docs(mut docs: Vec<SwDoc>) -> Vec<SwDoc> {
    docs.retain(|d| !d.path.is_empty() && d.path.len() < 4096);
    docs.sort_by(|a, b| a.path.cmp(&b.path));
    docs.dedup_by(|a, b| a.path == b.path);
    docs.truncate(SW_DOCS_MAX);
    docs
}

/// How long a newest-version row answers `/status` before it is asked for again.
/// The pane asks every 4 s for as long as a document is open, and each answer
/// was one more request for a row that had not changed.
const VERSION_CACHE_MS: u64 = 60_000;

/// The newest version row of a file, by file id, with when it was read. Only
/// what is shown reads from here; whatever acts on a version asks the server.
#[derive(Default)]
pub(crate) struct VersionCache(HashMap<String, (Value, u64)>);

impl VersionCache {
    pub(crate) fn get(&self, file_id: &str, now: u64) -> Option<Value> {
        let (row, at) = self.0.get(file_id)?;
        (now.saturating_sub(*at) < VERSION_CACHE_MS).then(|| row.clone())
    }

    pub(crate) fn put(&mut self, file_id: &str, row: Value, now: u64) {
        // Nobody removes a file that was only looked at once.
        if self.0.len() >= 4096 {
            self.0.retain(|_, (_, at)| now.saturating_sub(*at) < VERSION_CACHE_MS);
        }
        self.0.insert(file_id.to_string(), (row, now));
    }

    pub(crate) fn forget(&mut self, file_id: &str) {
        self.0.remove(file_id);
    }

    pub(crate) fn clear(&mut self) {
        self.0.clear();
    }
}

/// Hashes of local copies, for what is only SHOWN: a pane that asks every 4 s
/// must not read a large assembly from disk each time. Good while the size and
/// the time of the file are what they were. What acts on a copy hashes it again.
#[derive(Default)]
pub(crate) struct HashCache(HashMap<String, (u64, SystemTime, String)>);

impl HashCache {
    pub(crate) fn get(&self, path: &str, len: u64, at: SystemTime) -> Option<String> {
        let (l, t, sha) = self.0.get(&norm_path(path))?;
        (*l == len && *t == at).then(|| sha.clone())
    }

    pub(crate) fn put(&mut self, path: &str, len: u64, at: SystemTime, sha: String) {
        if self.0.len() >= 20_000 {
            self.0.clear();
        }
        self.0.insert(norm_path(path), (len, at, sha));
    }
}

/// Lists that are the same for as long as a file's newest version is: its versions, and
/// what it uses. The pane asks on every change of document, and each was a page of rows.
#[derive(Default)]
pub(crate) struct Kept(HashMap<String, (String, Value, u64)>);

/// A list is asked for again after this in any case.
const KEPT_MS: u64 = 3_600_000;
/// What uses a file changes with other files' check-ins.
pub(crate) const USED_IN_MS: u64 = 600_000;
/// The team's last check-ins.
const RECENT_MS: u64 = 600_000;

impl Kept {
    fn get(&self, key: &str, head: &str, now: u64, ms: u64) -> Option<Value> {
        let (h, v, at) = self.0.get(key)?;
        (h == head && now.saturating_sub(*at) < ms).then(|| v.clone())
    }

    fn put(&mut self, key: &str, head: &str, v: Value, now: u64) {
        if self.0.len() >= 2000 {
            self.0.clear();
        }
        self.0.insert(key.to_string(), (head.to_string(), v, now));
    }
}

/// Version rows never change once written, so they are kept by id; and which
/// version some bytes are, by file and hash. `None`: they are no version, which
/// may change (a check-in), so it is forgotten with the file's newest version.
#[derive(Default)]
pub(crate) struct KnownVersions {
    pub(crate) by_id: HashMap<String, Value>,
    pub(crate) by_sha: HashMap<(String, String), (Option<i64>, u64)>,
}

impl KnownVersions {
    fn bound(&mut self) {
        if self.by_id.len() > 30_000 {
            self.by_id.clear();
        }
        if self.by_sha.len() > 30_000 {
            self.by_sha.clear();
        }
    }
}

/// A write under way, as the pane and the updater hear of it.
#[derive(Clone, Debug, Default)]
pub(crate) struct Work {
    pub op: &'static str,
    pub name: String,
    pub path: String,
    pub since: u64,
}

/// Files with a write under way (check-out, check-in, cancel, get latest, add).
type BusySet = Arc<Mutex<HashMap<String, Work>>>;

/// Held while one runs; the file is free again when it is dropped.
pub(crate) struct Busy {
    set: BusySet,
    key: String,
    app: Option<AppHandle>,
}

/// The UI holds the updater's countdown while there is any.
fn tell_busy(app: Option<&AppHandle>, set: &BusySet) {
    if let Some(app) = app {
        let n = set.lock().unwrap_or_else(|e| e.into_inner()).len();
        let _ = app.emit("bridge://busy", n);
    }
}

impl Drop for Busy {
    fn drop(&mut self) {
        self.set.lock().unwrap_or_else(|e| e.into_inner()).remove(&self.key);
        tell_busy(self.app.as_ref(), &self.set);
    }
}

/// None: another one is still running for this file. The add-in gives up
/// waiting after 15 s while Helios works on, and a second press used to start
/// the same upload again.
pub(crate) fn claim_busy(set: &BusySet, key: &str, work: Work, app: Option<AppHandle>) -> Option<Busy> {
    {
        let mut all = set.lock().unwrap_or_else(|e| e.into_inner());
        if all.contains_key(key) {
            return None;
        }
        all.insert(key.to_string(), work);
    }
    tell_busy(app.as_ref(), set);
    Some(Busy { set: set.clone(), key: key.to_string(), app })
}

/// What the UI last heard from the server, kept in this side's own clock: a page that
/// hangs cannot say that it does.
#[derive(Clone, Debug, Default)]
pub(crate) struct Fresh {
    pub locks_at: Option<u64>,
    pub files_at: Option<u64>,
    pub server_ok: Option<bool>,
    pub offline: bool,
    pub error: Option<String>,
}

/// What the UI says after a look at the server.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FreshNews {
    #[serde(default)]
    pub locks: bool,
    #[serde(default)]
    pub files: bool,
    /// How long the look took: what it brought is as old as its beginning.
    #[serde(default)]
    pub took_ms: u64,
    #[serde(default)]
    pub server_ok: Option<bool>,
    #[serde(default)]
    pub offline: bool,
    #[serde(default)]
    pub error: Option<String>,
}

impl Fresh {
    fn hear(&mut self, n: &FreshNews, now: u64) {
        if n.locks {
            self.locks_at = Some(now.saturating_sub(n.took_ms));
        }
        if n.files {
            self.files_at = Some(now);
        }
        if n.locks || n.files {
            self.error = None;
        }
        if n.error.is_some() {
            self.error = n.error.clone();
        }
        self.server_ok = n.server_ok;
        self.offline = n.offline;
    }
}

/// SOLIDWORKS holds this path with changes that are not on disk.
fn unsaved_among(docs: &[SwDoc], path: &str) -> bool {
    let target = norm_path(path);
    docs.iter().any(|d| d.dirty && norm_path(&d.path) == target)
}

/// An optimistic, bridge-originated change to a file that the frontend's pushed
/// snapshot hasn't caught up to yet. Held per file_id so a concurrent
/// `bridge_set_snapshot` (the UI's periodic full-snapshot push) can't revert a
/// lock/version the bridge applied a moment ago via a `/checkout` or `/checkin`.
/// Each override is dropped once an incoming snapshot already reflects it.
#[derive(Clone, Debug, Default)]
pub struct OptimisticOverride {
    /// `Some(lock)` = locked-by-me applied; `Some(None)` inner = explicitly
    /// cleared (check-in). `None` = no optimistic lock change pending.
    pub lock: Option<Option<LockInfo>>,
    /// Optimistic latest-version pointer set on check-in, pending UI confirmation.
    pub latest_version_id: Option<String>,
    /// Wall-clock millis (`now_ms`) when this override was applied. Overrides
    /// EXPIRE: they exist only to cover the sub-second window between a bridge
    /// op and the UI's next snapshot push. Without a TTL a `/checkin` override
    /// (`lock: Some(None)`) that a coworker's immediate check-out contradicts is
    /// never confirmed, so every later push gets the stale value re-applied and
    /// `/status`, `/status-batch`, `/files` and the Explorer overlay all report
    /// the file available until the app restarts (mirror case: an admin
    /// force-unlock stays invisible after `mark_locked_by_me`).
    pub applied_ms: u64,
}

/// Mutable bridge state, guarded for access from the HTTP server thread.
#[derive(Default)]
pub struct Inner {
    pub session: Option<Session>,
    pub snapshot: Snapshot,
    /// Per-file optimistic overrides not yet confirmed by a frontend snapshot
    /// push. Keyed by file_id. Empty in steady state.
    pub optimistic: HashMap<String, OptimisticOverride>,
    /// `norm_path(local_path)` → index into `snapshot.files`, rebuilt whenever
    /// the snapshot is replaced (`apply_snapshot`). Makes `file_by_path` O(1)
    /// instead of an O(files) scan with two allocations per file under the read
    /// lock (multiplied by every path in a `/status-batch`). The optimistic
    /// mutators only touch lock/version fields, never paths, so they don't
    /// invalidate it.
    pub path_index: HashMap<String, usize>,
    pub(crate) fresh: Fresh,
    /// The server refused the token, also after it was asked to be renewed.
    pub(crate) sign_in_ran_out: bool,
}

impl Inner {
    /// A list of the person who is signed in has arrived.
    pub(crate) fn ready(&self) -> bool {
        matches!((&self.session, &self.snapshot.user_id), (Some(s), Some(u)) if s.user_id == *u)
    }

    /// What one person could see says nothing about another, nor about nobody.
    fn forget_person(&mut self) {
        self.snapshot = Snapshot::default();
        self.optimistic.clear();
        self.path_index.clear();
        self.fresh = Fresh::default();
        self.sign_in_ran_out = false;
    }
}

/// How long after the last authenticated add-in request we still consider the
/// add-in "connected". The add-in polls /health well within this window; once it
/// stops (SOLIDWORKS closed, add-in disabled), activity goes stale and the
/// frontend stops the expensive vault-structure refresh — the snapshot is only
/// consumed by the add-in, so nothing observes the staleness while it's gone.
const ADDIN_IDLE_MS: u64 = 90_000;

/// How long an unconfirmed optimistic override keeps overriding pushed snapshots.
/// The UI pushes a fresh snapshot within a second or two of any bridge op, so a
/// few seconds is generous cover for the race; past that, an override that still
/// disagrees is far more likely to be STALE (a coworker grabbed the lock, an
/// admin force-unlocked) than early, and continuing to re-apply it hides the
/// real state indefinitely. Ceiling, not a schedule — a confirmed override is
/// dropped immediately, well before this.
const OPTIMISTIC_TTL_MS: u64 = 5_000;

/// How much later it is, in a test that does not wait an hour.
#[cfg(test)]
pub(crate) static LATER_MS: AtomicU64 = AtomicU64::new(0);

/// Wall-clock millis since the Unix epoch (matches JS `Date.now()`).
fn now_ms() -> u64 {
    #[cfg(test)]
    let later = LATER_MS.load(Ordering::Relaxed);
    #[cfg(not(test))]
    let later = 0;
    later
        + SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Is the add-in currently connected, given the last-seen request time? `last==0`
/// means "no request ever seen" → not active.
fn is_active(last_ms: u64, now: u64, idle_ms: u64) -> bool {
    last_ms != 0 && now.saturating_sub(last_ms) < idle_ms
}

/// Does a request at `now` represent a fresh connection (vs. an already-active
/// add-in)? True on the very first request and whenever the add-in had gone
/// idle — the caller fires an immediate snapshot refresh on these.
fn reconnected(prev_ms: u64, now: u64, idle_ms: u64) -> bool {
    prev_ms == 0 || now.saturating_sub(prev_ms) >= idle_ms
}

/// Shared bridge state: an immutable per-launch auth `token` for the loopback
/// API plus the mutable [`Inner`] the frontend keeps current.
pub struct BridgeState {
    /// Per-launch random secret the add-in must present as a bearer token.
    pub token: String,
    /// Reused HTTP client for native Supabase REST calls (metadata ops).
    pub(crate) http: reqwest::Client,
    /// App handle, set at startup, used to emit blob-op events to the UI.
    app: OnceLock<AppHandle>,
    /// In-flight forwarded blob ops, and whether the UI is there to run them.
    pub(crate) ops: ops::Ops,
    /// This process's `bridge.json`, once it serves.
    mine: OnceLock<discovery::Mine>,
    /// Somebody writes `shell-state.json` off the threads that answer.
    shell: OnceLock<std::sync::mpsc::Sender<()>>,
    /// Wall-clock millis of the last authenticated add-in request, or 0 if none
    /// yet. Updated by the request guard; read by the frontend (via
    /// `bridge_addin_active`) to gate the expensive vault-structure refresh.
    last_activity: AtomicU64,
    /// What SOLIDWORKS last said it holds, and when (wall-clock millis).
    sw_docs: Mutex<(Vec<SwDoc>, u64)>,
    sw_year: Mutex<Option<u32>>,
    versions: Mutex<VersionCache>,
    busy: BusySet,
    /// Copies replaced here while SOLIDWORKS may hold the older bytes (a Get
    /// Latest on an open document). The next check-out has it load them again:
    /// unlocked in place, the older model could be saved over the newer one.
    reload_owed: Mutex<HashSet<String>>,
    ui: Mutex<UiInfo>,
    hashes: Mutex<HashCache>,
    known: Mutex<KnownVersions>,
    kept: Mutex<Kept>,
    /// The newest version last heard of, by file: not for how long, unlike `versions`.
    heads: Mutex<HashMap<String, String>>,
    /// The SOLIDWORKS year of a local copy, by path, while its size and time hold.
    years: Mutex<HashMap<String, (u64, SystemTime, Option<u32>)>>,
    /// The team's last check-ins, and when they were read.
    recent: Mutex<(Value, u64)>,
    inner: RwLock<Inner>,
    /// Where a test hears what is said to the window.
    #[cfg(test)]
    pub(crate) ear: Mutex<Option<Ear>>,
}

#[cfg(test)]
pub(crate) type Ear = Box<dyn Fn(&str, &Value) + Send + Sync>;

/// How long one native Supabase call may take. They are single rows. Without a
/// limit a request that is never answered (a dead connection after sleep or a
/// network change) kept its file claimed (`claim_busy`) for as long as Helios
/// ran, now that the work no longer stops when the add-in hangs up: every later
/// check-out, check-in or cancel of that file answered "still working".
const HTTP_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(30);

fn http_client(timeout: std::time::Duration) -> reqwest::Client {
    reqwest::Client::builder()
        .timeout(timeout)
        .build()
        .unwrap_or_else(|_| reqwest::Client::new())
}

impl BridgeState {
    pub fn new() -> Self {
        Self {
            token: random_token(),
            http: http_client(HTTP_TIMEOUT),
            app: OnceLock::new(),
            ops: ops::Ops::default(),
            mine: OnceLock::new(),
            shell: OnceLock::new(),
            last_activity: AtomicU64::new(0),
            sw_docs: Mutex::new((Vec::new(), 0)),
            sw_year: Mutex::new(None),
            versions: Mutex::new(VersionCache::default()),
            busy: BusySet::default(),
            reload_owed: Mutex::new(HashSet::new()),
            ui: Mutex::new(UiInfo::default()),
            hashes: Mutex::new(HashCache::default()),
            known: Mutex::new(KnownVersions::default()),
            kept: Mutex::new(Kept::default()),
            heads: Mutex::new(HashMap::new()),
            years: Mutex::new(HashMap::new()),
            recent: Mutex::new((Value::Null, 0)),
            inner: RwLock::new(Inner::default()),
            #[cfg(test)]
            ear: Mutex::new(None),
        }
    }

    /// The newest version row last read for this file, while it is young enough.
    pub(crate) fn cached_version(&self, file_id: &str) -> Option<Value> {
        self.versions.lock().unwrap_or_else(|e| e.into_inner()).get(file_id, now_ms())
    }

    /// What a list of this file is true for: the newest version by both who know of one.
    pub(crate) fn head_of(&self, f: &SnapshotFile) -> String {
        let heard = self.heads.lock().unwrap_or_else(|e| e.into_inner()).get(&f.file_id).cloned();
        format!("{}|{}", f.latest_version_id.as_deref().unwrap_or(""), heard.unwrap_or_default())
    }

    pub(crate) fn kept(&self, what: &str, f: &SnapshotFile, ms: Option<u64>) -> Option<Value> {
        let head = self.head_of(f);
        self.kept.lock().unwrap_or_else(|e| e.into_inner()).get(&format!("{what} {}", f.file_id), &head, now_ms(), ms.unwrap_or(KEPT_MS))
    }

    /// `head`: as it was before the list was asked for.
    pub(crate) fn keep(&self, what: &str, f: &SnapshotFile, head: &str, v: &Value) {
        self.kept.lock().unwrap_or_else(|e| e.into_inner()).put(&format!("{what} {}", f.file_id), head, v.clone(), now_ms());
    }

    pub(crate) fn remember_version(&self, file_id: &str, row: Value) {
        if let Some(id) = row.get("id").and_then(Value::as_str) {
            let mut h = self.heads.lock().unwrap_or_else(|e| e.into_inner());
            if h.len() > 30_000 {
                h.clear();
            }
            h.insert(file_id.to_string(), id.to_string());
        }
        self.versions.lock().unwrap_or_else(|e| e.into_inner()).put(file_id, row, now_ms());
    }

    /// A check-in through the bridge made a newer one.
    pub(crate) fn forget_version(&self, file_id: &str) {
        self.versions.lock().unwrap_or_else(|e| e.into_inner()).forget(file_id);
    }

    fn forget_versions(&self) {
        self.versions.lock().unwrap_or_else(|e| e.into_inner()).clear();
        *self.kept.lock().unwrap_or_else(|e| e.into_inner()) = Kept::default();
        self.heads.lock().unwrap_or_else(|e| e.into_inner()).clear();
    }

    /// A write that was sent and not answered: the window looks at the locks at once, and
    /// what is said of it is said from a list that is newer than it.
    pub(crate) fn unanswered(&self) {
        let _ = self.emit("bridge://refresh-locks", &Value::Null);
    }

    /// It is in a vault that could not be read.
    pub(crate) fn unread(&self, path: &str) -> bool {
        let inner = self.read();
        let s = &inner.snapshot;
        let Some(root) = s.vault_root.as_deref().filter(|_| !s.unread.is_empty()) else { return false };
        let (p, root) = (norm_path(path), norm_path(root));
        let Some(rest) = p.strip_prefix(&root).and_then(|r| r.strip_prefix('/')) else { return false };
        let top = rest.split('/').next().unwrap_or("");
        s.unread.iter().any(|u| norm_path(u) == top)
    }

    /// The server took the token: whatever was said of the sign-in before is over.
    pub(crate) fn signed_in_after_all(&self) {
        if self.read().sign_in_ran_out {
            self.write().sign_in_ran_out = false;
        }
    }

    pub(crate) fn theme(&self) -> Option<String> {
        self.ui.lock().unwrap_or_else(|e| e.into_inner()).theme.clone()
    }

    /// Read something of it.
    pub(crate) fn ui<T>(&self, read: impl FnOnce(&UiInfo) -> T) -> T {
        read(&self.ui.lock().unwrap_or_else(|e| e.into_inner()))
    }

    /// Which SOLIDWORKS saved these copies, from the end of each file. Read once.
    pub(crate) async fn saved_in(&self, paths: &[String]) -> Vec<Option<u32>> {
        let list = paths.to_vec();
        let stamps: Vec<Option<(u64, SystemTime)>> = off_thread(move || {
            list.iter().map(|p| std::fs::metadata(p).ok().and_then(|m| Some((m.len(), m.modified().ok()?)))).collect()
        })
        .await
        .unwrap_or_else(|| vec![None; paths.len()]);
        let mut out: Vec<Option<Option<u32>>> = {
            let y = self.years.lock().unwrap_or_else(|e| e.into_inner());
            paths
                .iter()
                .zip(&stamps)
                .map(|(p, s)| match (s, y.get(&norm_path(p))) {
                    (None, _) => Some(None), // not here
                    (Some((l, t)), Some((ol, ot, year))) if l == ol && t == ot => Some(*year),
                    _ => None,
                })
                .collect()
        };
        let ask: Vec<usize> = (0..paths.len()).filter(|&i| out[i].is_none()).collect();
        if !ask.is_empty() {
            let list: Vec<String> = ask.iter().map(|&i| paths[i].clone()).collect();
            let years = crate::commands::sw_version::sw_saved_in(list).await.unwrap_or_default();
            let mut y = self.years.lock().unwrap_or_else(|e| e.into_inner());
            if y.len() > 30_000 {
                y.clear();
            }
            for (k, &i) in ask.iter().enumerate() {
                let year = years.get(k).copied().flatten();
                out[i] = Some(year);
                if let Some((l, t)) = stamps[i] {
                    y.insert(norm_path(&paths[i]), (l, t, year));
                }
            }
        }
        out.into_iter().map(Option::flatten).collect()
    }

    pub(crate) fn recent_cached(&self) -> Option<Value> {
        let r = self.recent.lock().unwrap_or_else(|e| e.into_inner());
        (now_ms().saturating_sub(r.1) < RECENT_MS).then(|| r.0.clone()).filter(|v| !v.is_null())
    }

    pub(crate) fn remember_recent(&self, rows: Value) {
        *self.recent.lock().unwrap_or_else(|e| e.into_inner()) = (rows, now_ms());
    }

    fn set_ui(&self, ui: UiInfo) {
        *self.ui.lock().unwrap_or_else(|e| e.into_inner()) = ui;
    }

    /// The hash of a local copy for showing, see [`HashCache`].
    pub(crate) async fn shown_sha(&self, path: &str) -> Result<String, String> {
        let meta = stat(path).await.map_err(|e| e.to_string())?;
        let at = meta.modified().map_err(|e| e.to_string())?;
        if let Some(sha) = self.hashes.lock().unwrap_or_else(|e| e.into_inner()).get(path, meta.len(), at) {
            return Ok(sha);
        }
        let sha = crate::commands::scan_folder::file_sha256(path.to_string()).await?;
        // Written meanwhile: these bytes are not what that time and size say.
        let same = stat(path).await.map(|m| m.len() == meta.len() && m.modified().ok() == Some(at)).unwrap_or(false);
        if same {
            self.hashes.lock().unwrap_or_else(|e| e.into_inner()).put(path, meta.len(), at, sha.clone());
        }
        Ok(sha)
    }

    pub(crate) fn version_by_id(&self, id: &str) -> Option<Value> {
        self.known.lock().unwrap_or_else(|e| e.into_inner()).by_id.get(id).cloned()
    }

    pub(crate) fn remember_versions_by_id(&self, rows: &[Value]) {
        let mut k = self.known.lock().unwrap_or_else(|e| e.into_inner());
        k.bound();
        for r in rows {
            if let Some(id) = r.get("id").and_then(|v| v.as_str()) {
                k.by_id.insert(id.to_string(), r.clone());
            }
        }
    }

    /// Outer None: not asked yet, or a "no version" answer that is too old.
    pub(crate) fn version_of_bytes(&self, file_id: &str, sha: &str) -> Option<Option<i64>> {
        let k = self.known.lock().unwrap_or_else(|e| e.into_inner());
        let (num, at) = k.by_sha.get(&(file_id.to_string(), sha.to_ascii_lowercase()))?;
        (num.is_some() || now_ms().saturating_sub(*at) < VERSION_CACHE_MS).then_some(*num)
    }

    pub(crate) fn remember_bytes(&self, file_id: &str, sha: &str, num: Option<i64>) {
        let mut k = self.known.lock().unwrap_or_else(|e| e.into_inner());
        k.bound();
        k.by_sha.insert((file_id.to_string(), sha.to_ascii_lowercase()), (num, now_ms()));
    }

    /// See [`claim_busy`].
    pub(crate) fn claim(&self, key: &str, op: &'static str, name: &str, path: &str) -> Option<Busy> {
        let work = Work { op, name: name.to_string(), path: path.to_string(), since: now_ms() };
        claim_busy(&self.busy, key, work, self.app.get().cloned())
    }

    /// The writes under way, longest first.
    pub(crate) fn working(&self) -> Vec<Work> {
        let mut all: Vec<Work> = self.busy.lock().unwrap_or_else(|e| e.into_inner()).values().cloned().collect();
        all.sort_by_key(|w| w.since);
        all
    }

    /// Wait, at most this long, for the writes under way: before Helios goes.
    pub(crate) fn wait_idle(&self, limit: std::time::Duration) {
        wait_idle(&self.busy, limit);
    }

    /// Another page is loading in Helios's window.
    pub(crate) fn page_gone(&self) {
        self.ops.page_gone();
    }

    /// Out of the way of an add-in that would look for a Helios that is gone.
    pub(crate) fn retire(&self) {
        if let Some(m) = self.mine.get() {
            discovery::remove(&discovery_dir(), m);
        }
    }

    /// The token was refused: have the UI renew it, and wait a moment for that.
    pub(crate) async fn renewed(&self, old: &str) -> Option<Session> {
        let _ = self.emit("bridge://refresh-session", &Value::Null);
        for _ in 0..80 {
            if let Some(s) = self.session().filter(|s| s.access_token != old) {
                return Some(s);
            }
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        }
        self.write().sign_in_ran_out = true;
        None
    }

    /// See `reload_owed`.
    pub(crate) fn owe_reload(&self, path: &str) {
        self.reload_owed.lock().unwrap_or_else(|e| e.into_inner()).insert(norm_path(path));
    }

    pub(crate) fn take_reload(&self, path: &str) -> bool {
        self.reload_owed.lock().unwrap_or_else(|e| e.into_inner()).remove(&norm_path(path))
    }

    /// See [`unsaved_among`]. Up to 8 s old: the add-in reports that often.
    pub(crate) fn unsaved_in_sw(&self, path: &str) -> bool {
        unsaved_among(&self.sw_docs(), path)
    }

    /// Keep the latest report. True when it says something else than before, or when
    /// the last one was too old to count: the same again is news then.
    pub(crate) fn set_sw_docs(&self, docs: Vec<SwDoc>) -> bool {
        let mut cur = self.sw_docs.lock().unwrap_or_else(|e| e.into_inner());
        let changed = sw_docs_news(&cur, &docs, now_ms());
        *cur = (docs, now_ms());
        changed
    }

    pub(crate) fn set_sw_year(&self, year: Option<u32>) {
        *self.sw_year.lock().unwrap_or_else(|e| e.into_inner()) = year.filter(|y| (2000..2200).contains(y));
    }

    /// The year of the SOLIDWORKS that reports. None: none does, or it is an older add-in.
    pub(crate) fn sw_year(&self) -> Option<u32> {
        let at = self.sw_docs.lock().unwrap_or_else(|e| e.into_inner()).1;
        if sw_docs_stale(at, now_ms()) { None } else { *self.sw_year.lock().unwrap_or_else(|e| e.into_inner()) }
    }

    pub(crate) fn helios_folder(&self) -> Option<String> {
        self.ui(|u| u.root.clone()).filter(|r| !r.is_empty())
    }

    /// The latest report, or nothing once SOLIDWORKS has gone quiet.
    pub(crate) fn sw_docs(&self) -> Vec<SwDoc> {
        let cur = self.sw_docs.lock().unwrap_or_else(|e| e.into_inner());
        if sw_docs_stale(cur.1, now_ms()) { Vec::new() } else { cur.0.clone() }
    }

    /// Record an authenticated add-in request and report whether it's a fresh
    /// connection (first ever, or after the add-in had gone idle). The request
    /// guard calls this on every authed request and, on a reconnect, emits
    /// `bridge://addin-connected` so the frontend pushes a snapshot immediately.
    pub(crate) fn touch_activity(&self) -> bool {
        let now = now_ms();
        let prev = self.last_activity.swap(now, Ordering::Relaxed);
        reconnected(prev, now, ADDIN_IDLE_MS)
    }

    /// Is the add-in currently connected (an authed request within the idle
    /// window)? The frontend polls this to decide whether the periodic
    /// vault-structure refresh is worth doing.
    pub(crate) fn addin_active(&self) -> bool {
        is_active(self.last_activity.load(Ordering::Relaxed), now_ms(), ADDIN_IDLE_MS)
    }

    /// Clone of the current session, if signed in.
    pub(crate) fn session(&self) -> Option<Session> {
        self.read().session.clone()
    }

    /// Optimistically mark a file as checked-out-by-me in the snapshot, so a
    /// `/status` right after a `/checkout` reflects the new lock immediately —
    /// the frontend only re-pushes lock state on its poll interval, and a
    /// bridge-initiated check-out doesn't fire the in-app lock bus.
    pub(crate) fn mark_locked_by_me(&self, file_id: &str) {
        let Some(session) = self.session() else { return };
        let lock = LockInfo {
            name: session.display_name.clone().or_else(|| session.email.clone()),
            user_id: session.user_id,
            by_me: true,
            since: None,
        };
        let mut inner = self.write();
        // Record the override FIRST so a concurrent snapshot push that lands
        // between the two writes still re-applies it on merge.
        let ov = inner.optimistic.entry(file_id.to_string()).or_default();
        ov.lock = Some(Some(lock.clone()));
        ov.applied_ms = now_ms(); // (re)start the TTL — see OPTIMISTIC_TTL_MS
        if let Some(f) = inner.snapshot.files.iter_mut().find(|f| f.file_id == file_id) {
            f.lock = Some(lock);
        }
    }

    /// Optimistically clear a file's lock (check-in releases it).
    pub(crate) fn clear_lock(&self, file_id: &str) {
        let mut inner = self.write();
        let ov = inner.optimistic.entry(file_id.to_string()).or_default();
        ov.lock = Some(None);
        ov.applied_ms = now_ms();
        if let Some(f) = inner.snapshot.files.iter_mut().find(|f| f.file_id == file_id) {
            f.lock = None;
        }
    }

    /// Optimistically point a file at its new latest version (after a check-in),
    /// so `/status` reports the fresh version before the frontend's next push.
    pub(crate) fn set_latest_version_id(&self, file_id: &str, version_id: &str) {
        let mut inner = self.write();
        let ov = inner.optimistic.entry(file_id.to_string()).or_default();
        ov.latest_version_id = Some(version_id.to_string());
        ov.applied_ms = now_ms();
        if let Some(f) = inner.snapshot.files.iter_mut().find(|f| f.file_id == file_id) {
            f.latest_version_id = Some(version_id.to_string());
        }
    }

    /// Replace the snapshot with the frontend's freshly-pushed one, but re-apply
    /// any still-pending optimistic overrides so a concurrent UI push can't revert
    /// a lock/version the bridge applied a moment ago (after a `/checkout` or
    /// `/checkin`). An override is dropped once the incoming snapshot already
    /// reflects it — that's the UI confirming the change, making the override
    /// redundant and letting genuine later remote changes through.
    pub(crate) fn apply_snapshot(&self, snapshot: Snapshot) {
        let mut inner = self.write();
        // Read as somebody who is not signed in now (or any more).
        if snapshot.user_id.is_none() || inner.session.as_ref().map(|s| &s.user_id) != snapshot.user_id.as_ref() {
            return;
        }
        let Inner { snapshot: cur, optimistic, path_index, .. } = &mut *inner;
        *cur = merge_snapshot(snapshot, optimistic, now_ms());
        *path_index = build_path_index(cur);
    }

    /// Write the path→state cache the Windows Explorer shell extensions read for
    /// overlay icons / status columns / context-menu enablement. Keyed by
    /// normalized path (forward slashes + lowercase) so the C# side can look up
    /// with the same normalization. Best-effort + cheap (it runs on every
    /// snapshot/lock change); failures are logged, never fatal.
    ///
    /// Takes a read lock, so callers MUST NOT hold the write lock when calling
    /// it (that would deadlock the RwLock) — call it after the mutating method
    /// returns.
    pub(crate) fn write_shell_state(&self) {
        // No bridge (not Windows): nothing reads it.
        if !cfg!(any(windows, debug_assertions)) {
            return;
        }
        // Not on a thread that answers the add-in, nor the UI's: a disk can be slow.
        if let Some(tx) = self.shell.get() {
            let _ = tx.send(());
            return;
        }
        self.write_shell_state_to(&discovery_dir());
    }

    /// Inner of [`write_shell_state`] taking an explicit dir, so tests don't have
    /// to mutate the process-global `LOCALAPPDATA`.
    fn write_shell_state_to(&self, dir: &std::path::Path) {
        // Build the JSON under the read lock, then drop the lock before touching
        // the filesystem. The build itself lives in the free `build_shell_state`
        // so it can be unit-tested without constructing a `BridgeState` (which
        // would link the bridge's reqwest/HTTP stack into the test binary).
        let body = {
            let inner = self.read();
            build_shell_state(&inner.snapshot)
        };
        let path = dir.join("shell-state.json");
        let _ = std::fs::create_dir_all(dir);
        match serde_json::to_vec(&body) {
            Ok(bytes) => {
                if let Err(e) = std::fs::write(&path, bytes) {
                    eprintln!("bridge: write shell-state failed: {e}");
                }
            }
            Err(e) => eprintln!("bridge: serialize shell-state failed: {e}"),
        }
    }

    /// The app handle, once startup has set it (used to resolve bundled
    /// resources like the SW read-only helper).
    pub(crate) fn app_handle(&self) -> Option<&AppHandle> {
        self.app.get()
    }

    /// Emit an event to the UI (used to forward blob ops). Errors if the app
    /// handle isn't set yet (shouldn't happen post-setup).
    pub(crate) fn emit(&self, event: &str, payload: &Value) -> Result<(), String> {
        #[cfg(test)]
        if let Some(ear) = self.ear.lock().unwrap_or_else(|e| e.into_inner()).as_ref() {
            ear(event, payload);
            return Ok(());
        }
        let app = self.app.get().ok_or("bridge: app handle not ready")?;
        app.emit(event, payload).map_err(|e| e.to_string())
    }

    /// Resolve a local filesystem path (what the add-in knows) to the vault file
    /// in the current snapshot, if it's tracked. Matching is path-normalized.
    pub(crate) fn file_by_path(&self, path: &str) -> Option<SnapshotFile> {
        let inner = self.read();
        lookup_by_path(&inner.snapshot, &inner.path_index, path).cloned()
    }

    /// Read access. Recovers from a poisoned lock instead of panicking — the
    /// state is plain data, so a panic in a prior holder is non-fatal (matches
    /// the `PendingOpenFiles` pattern in `lib.rs`).
    pub(crate) fn read(&self) -> RwLockReadGuard<'_, Inner> {
        self.inner.read().unwrap_or_else(|e| e.into_inner())
    }

    fn write(&self) -> RwLockWriteGuard<'_, Inner> {
        self.inner.write().unwrap_or_else(|e| e.into_inner())
    }
}

impl Default for BridgeState {
    fn default() -> Self {
        Self::new()
    }
}

/// Several workers, and nothing that waits for a disk runs on one (`off_thread`):
/// on a single thread one slow share kept `/health` from answering, and a Helios that
/// is fine looked gone.
fn bridge_runtime() -> std::io::Result<tokio::runtime::Runtime> {
    tokio::runtime::Builder::new_multi_thread().worker_threads(3).thread_name("helios-bridge-io").enable_all().build()
}

/// Run something that may wait for a disk or a share. None: it panicked.
pub(crate) async fn off_thread<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Option<T> {
    tokio::task::spawn_blocking(f).await.ok()
}

pub(crate) async fn stat(path: &str) -> std::io::Result<std::fs::Metadata> {
    let path = path.to_string();
    off_thread(move || std::fs::metadata(path)).await.unwrap_or_else(|| Err(std::io::Error::other("could not be looked at")))
}

pub(crate) async fn mark_readonly(path: &str, readonly: bool) -> Result<(), String> {
    let path = path.to_string();
    off_thread(move || crate::commands::set_readonly::set_path_readonly(path, readonly)).await.unwrap_or_else(|| Err("it failed".into()))
}

fn wait_idle(set: &BusySet, limit: std::time::Duration) {
    let begun = std::time::Instant::now();
    while begun.elapsed() < limit && !set.lock().unwrap_or_else(|e| e.into_inner()).is_empty() {
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
}

/// How long Quit and a relaunch wait for a write that is under way.
const LEAVE_WAIT: std::time::Duration = std::time::Duration::from_secs(20);

/// Leave when the writes under way are done, but not later than [`LEAVE_WAIT`]. A
/// second press leaves at once.
pub fn leave_when_idle(app: &AppHandle, go: impl FnOnce(&AppHandle) + Send + 'static) {
    static LEAVING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    let Some(state) = app.try_state::<Arc<BridgeState>>().map(|s| s.inner().clone()) else {
        go(app);
        return;
    };
    let work = state.working();
    if work.is_empty() || LEAVING.swap(true, Ordering::SeqCst) {
        go(app);
        return;
    }
    let message = format!("Helios closes when it has finished {}, in {} seconds at the latest.", work[0].name, LEAVE_WAIT.as_secs());
    let _ = state.emit("bridge://note", &serde_json::json!({ "message": message }));
    let app = app.clone();
    std::thread::spawn(move || {
        state.wait_idle(LEAVE_WAIT);
        go(&app);
    });
}

/// Ask the UI whether it is there (see `ops`), take the discovery file over when its
/// Helios is gone. While an add-in is connected: nobody else needs either.
async fn look_after(state: Arc<BridgeState>) {
    let mut since_ping = 0u32;
    let mut ticks = 0u32;
    loop {
        tokio::time::sleep(std::time::Duration::from_secs(1)).await;
        ticks += 1;
        since_ping += 1;
        let every = if !state.read().ready() { 2 } else if state.ops.waiting() { 5 } else { 10 };
        if since_ping >= every && (state.addin_active() || state.ops.waiting()) {
            since_ping = 0;
            let _ = state.emit("bridge://ping", &Value::Null);
        }
        if cfg!(windows) && ticks % 5 == 0 {
            if let Some(m) = state.mine.get().cloned() {
                let _ = off_thread(move || discovery::keep(&discovery_dir(), &m)).await;
            }
        }
    }
}

/// Start the bridge: bind a loopback port, advertise it + the token in the
/// discovery file, and serve the API on a dedicated thread + runtime (kept off
/// Tauri's runtime so it stays responsive regardless of UI/window state).
pub fn start(app: AppHandle, state: Arc<BridgeState>) -> Result<(), String> {
    let _ = state.app.set(app);
    // Port 0 => the OS hands us a free port; we read it back and advertise it,
    // so there's never a fixed-port clash with another app.
    let listener = std::net::TcpListener::bind(("127.0.0.1", 0))
        .map_err(|e| format!("bridge: bind 127.0.0.1: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("bridge: local_addr: {e}"))?
        .port();
    listener
        .set_nonblocking(true)
        .map_err(|e| format!("bridge: set_nonblocking: {e}"))?;

    let mine = discovery::Mine::new(port, &state.token);
    let _ = state.mine.set(mine.clone());
    let (tx, rx) = std::sync::mpsc::channel::<()>();
    let _ = state.shell.set(tx);
    let shell = state.clone();
    let _ = std::thread::Builder::new().name("helios-shell-state".into()).spawn(move || {
        while rx.recv().is_ok() {
            // Asked several times meanwhile: written once.
            while rx.try_recv().is_ok() {}
            shell.write_shell_state_to(&discovery_dir());
        }
    });

    std::thread::Builder::new()
        .name("helios-bridge".into())
        .spawn(move || {
            let rt = match bridge_runtime() {
                Ok(rt) => rt,
                Err(e) => {
                    eprintln!("bridge: failed to build runtime: {e}");
                    return;
                }
            };
            rt.block_on(async move {
                let listener = match tokio::net::TcpListener::from_std(listener) {
                    Ok(l) => l,
                    Err(e) => {
                        eprintln!("bridge: from_std: {e}");
                        return;
                    }
                };
                // Only now: who reads it may ask at once. A file that could not be
                // written is tried again (`look_after`).
                if let Err(e) = discovery::write(&discovery_dir(), &mine) {
                    eprintln!("{e}");
                }
                tokio::spawn(look_after(state.clone()));
                if let Err(e) = axum::serve(listener, server::router(state)).await {
                    eprintln!("bridge: server exited: {e}");
                }
            });
        })
        .map_err(|e| format!("bridge: spawn thread: {e}"))?;

    eprintln!("helios-vault-bridge listening on 127.0.0.1:{port}");
    Ok(())
}

/// Location of the discovery file the add-in reads to find the bridge:
/// `%LOCALAPPDATA%\Helios\bridge.json`.
fn discovery_dir() -> PathBuf {
    std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir)
        .join("Helios")
}

/// Normalize a filesystem path for matching: forward slashes, lowercase, no
/// trailing slash. SOLIDWORKS reports `C:\dir\part.SLDPRT`; the snapshot stores
/// `localDestPath`-style forward-slash paths — normalizing both the same way
/// lets `/status?path=` reverse-resolve regardless of separator/case.
///
/// ASCII-only case folding is deliberate. Windows (and .NET, which the add-in
/// and shell extensions are written in) compares paths with ORDINAL
/// case-insensitivity; Rust's Unicode `to_lowercase` folds more aggressively —
/// U+212A KELVIN SIGN becomes `k`, U+0130 becomes `i̇` — so two paths NTFS
/// considers distinct would collide here. `file_by_path` returns the FIRST
/// match, so a collision silently resolves `/checkout` and `/checkin` to the
/// wrong file_id. `to_ascii_lowercase` matches what the OS and the C# side do.
pub(crate) fn norm_path(p: &str) -> String {
    p.replace('\\', "/").trim_end_matches('/').to_ascii_lowercase()
}

/// Build the `norm_path(local_path)` → index map for a snapshot. Keeps the
/// FIRST file for a colliding normalized path, preserving the old linear
/// `find`'s first-match semantics exactly.
fn build_path_index(snapshot: &Snapshot) -> HashMap<String, usize> {
    let mut index = HashMap::with_capacity(snapshot.files.len());
    for (i, f) in snapshot.files.iter().enumerate() {
        index.entry(norm_path(&f.local_path)).or_insert(i);
    }
    index
}

/// Where a copy of an older version goes: never a vault folder, and a name that
/// is not the file's own (SOLIDWORKS opens one document of a name). Chosen here
/// alone, so no request says where bytes are written.
pub(crate) fn copy_dest(dir: &std::path::Path, name: &str, num: i64, sha: &str) -> PathBuf {
    let clean: String = name.chars().map(|c| if c.is_control() || r#"<>:"/\|?*"#.contains(c) { '_' } else { c }).collect();
    let (stem, ext) = clean.rsplit_once('.').unwrap_or((clean.as_str(), ""));
    let file = if ext.is_empty() { format!("{stem} (v{num})") } else { format!("{stem} (v{num}).{ext}") };
    dir.join(sha.chars().filter(|c| c.is_ascii_hexdigit()).take(12).collect::<String>()).join(file)
}

/// Resolve `path` against a snapshot via its path index. Pure (no `self`) so it
/// is unit-testable without a `BridgeState`. The index is only ever rebuilt
/// together with the snapshot (`apply_snapshot`), but a hit is still
/// re-verified: if the indexed slot no longer holds that path (a snapshot
/// swapped without a rebuild) we fall back to the linear scan rather than
/// resolve to the wrong file.
fn lookup_by_path<'a>(
    snapshot: &'a Snapshot,
    index: &HashMap<String, usize>,
    path: &str,
) -> Option<&'a SnapshotFile> {
    let target = norm_path(path);
    let &i = index.get(&target)?;
    match snapshot.files.get(i) {
        Some(f) if norm_path(&f.local_path) == target => Some(f),
        _ => snapshot.files.iter().find(|f| norm_path(&f.local_path) == target),
    }
}

/// Merge a freshly-pushed snapshot with the still-pending optimistic overrides,
/// re-applying any the incoming snapshot hasn't caught up to and dropping (from
/// `optimistic`) any it has confirmed. Pure (no `self`, no I/O) so it can be
/// unit-tested without constructing a `BridgeState` (which links the bridge's
/// reqwest/HTTP stack into the test binary — see `build_shell_state`). Returns
/// the merged snapshot to store.
/// An override is dropped on EITHER condition:
///   1. **Confirmed** — the incoming snapshot already carries the value we
///      optimistically applied. That's the UI agreeing with us, so the override
///      is redundant; keeping it would make a genuine LATER remote change (a
///      coworker's check-out) get overridden back.
///   2. **Expired** — `OPTIMISTIC_TTL_MS` has passed since it was applied. An
///      override the UI never confirms is not "still racing", it's wrong: the
///      classic case is `/checkin` recording `lock: Some(None)` and a coworker
///      checking the file out a moment later, after which every push disagrees
///      forever and the whole app reports the file available until restart.
/// Confirmation is tracked per FIELD (lock and version expire independently),
/// so a confirmed lock can't be resurrected by a still-pending version pointer.
fn merge_snapshot(
    mut snapshot: Snapshot,
    optimistic: &mut HashMap<String, OptimisticOverride>,
    now: u64,
) -> Snapshot {
    optimistic.retain(|file_id, ov| {
        let Some(f) = snapshot.files.iter_mut().find(|f| &f.file_id == file_id) else {
            // File no longer in the snapshot — nothing to protect; drop it.
            return false;
        };
        // saturating_sub so a backwards clock step can't make an old override
        // look freshly applied and pin it in place.
        if now.saturating_sub(ov.applied_ms) >= OPTIMISTIC_TTL_MS {
            // Expired: let the pushed snapshot through untouched. Whatever the
            // server says is now more trustworthy than our stale guess.
            return false;
        }
        let mut still_pending = false;

        if let Some(want_lock) = &ov.lock {
            if lock_matches(&f.lock, want_lock) {
                // UI has caught up to our optimistic lock state — confirmed.
                ov.lock = None;
            } else {
                f.lock = want_lock.clone();
                still_pending = true;
            }
        }

        if let Some(want_ver) = &ov.latest_version_id {
            if f.latest_version_id.as_deref() == Some(want_ver.as_str()) {
                // Confirmed by the UI; stop overriding.
                ov.latest_version_id = None;
            } else {
                f.latest_version_id = Some(want_ver.clone());
                still_pending = true;
            }
        }

        still_pending
    });
    snapshot
}

/// Whether two optional lock states are equivalent for the purpose of confirming
/// an optimistic override: both unlocked, or both held by the same user with the
/// same by-me flag.
fn lock_matches(a: &Option<LockInfo>, b: &Option<LockInfo>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(x), Some(y)) => x.user_id == y.user_id && x.by_me == y.by_me,
        _ => false,
    }
}

/// Map a file's lock state to the compact state string the shell extensions key
/// their overlay icons / status text off of.
pub(crate) fn shell_state_for(f: &SnapshotFile) -> &'static str {
    match &f.lock {
        Some(l) if l.by_me => "out-me",
        Some(_) => "out-other",
        None => "available",
    }
}

/// Build the shell-state document (vault root + per-file overlay/status state),
/// keyed by normalized path (forward slashes + lowercase) so the C# shell side
/// looks up with the same normalization. Pure (no `self`, no I/O) so it can be
/// unit-tested without constructing a `BridgeState` — constructing one pulls the
/// bridge's reqwest/HTTP stack into the test binary, which on Windows then fails
/// to launch as a bare test executable (`STATUS_ENTRYPOINT_NOT_FOUND`).
pub(crate) fn build_shell_state(snapshot: &Snapshot) -> Value {
    let mut states = serde_json::Map::with_capacity(snapshot.files.len());
    for f in &snapshot.files {
        states.insert(
            norm_path(&f.local_path),
            serde_json::json!({
                "state": shell_state_for(f),
                "name": f.name,
                "fileId": f.file_id,
                "vault": f.vault_name,
                // Holder's auth uid when checked out by someone else (the
                // snapshot doesn't carry display names — the context menu
                // resolves the friendly name on demand via /status).
                "by": f.lock.as_ref().filter(|l| !l.by_me).map(|l| l.user_id.clone()),
            }),
        );
    }
    serde_json::json!({
        "vaultRoot": snapshot.vault_root,
        "files": states,
    })
}

/// 32 bytes of OS randomness, hex-encoded — the per-launch bridge secret.
fn random_token() -> String {
    let mut buf = [0u8; 32];
    getrandom::getrandom(&mut buf).expect("bridge: getrandom failed");
    buf.iter().map(|b| format!("{b:02x}")).collect()
}

/// 16 bytes of OS randomness, hex-encoded — a forwarded-op request id.
fn random_id() -> String {
    let mut buf = [0u8; 16];
    getrandom::getrandom(&mut buf).expect("bridge: getrandom failed");
    buf.iter().map(|b| format!("{b:02x}")).collect()
}

// ---------------------------------------------------------------------------
// Tauri commands — the frontend's push channel into the bridge.
// ---------------------------------------------------------------------------

/// Push (or refresh) the signed-in Supabase session. Called on every auth state
/// change so the Rust side always holds a live access token.
#[tauri::command]
pub fn bridge_set_session(state: State<'_, Arc<BridgeState>>, session: Session) {
    // Somebody else signed in: what the last person could see does not carry over.
    let other = state.read().session.as_ref().map(|s| s.user_id != session.user_id).unwrap_or(true);
    if other {
        state.forget_versions();
        // Their people list and what their bytes were. (The theme is the computer's.)
        state.set_ui(UiInfo { theme: state.theme(), root: state.helios_folder(), ..Default::default() });
        *state.known.lock().unwrap_or_else(|e| e.into_inner()) = KnownVersions::default();
        state.remember_recent(Value::Null);
    }
    {
        let mut inner = state.write();
        if other {
            inner.forget_person();
        }
        if inner.session.as_ref().map(|s| &s.access_token) != Some(&session.access_token) {
            inner.sign_in_ran_out = false;
        }
        inner.session = Some(session);
    }
    if other {
        state.write_shell_state();
    }
}

/// Clear the session on sign-out, so the bridge stops answering as that user.
#[tauri::command]
pub fn bridge_clear_session(state: State<'_, Arc<BridgeState>>) {
    {
        let mut inner = state.write();
        inner.session = None;
        // Their check-outs are not the next person's.
        inner.forget_person();
    }
    state.forget_versions();
    state.write_shell_state();
}

/// The op handler is there, or is not any more (see `ops`).
#[tauri::command]
pub fn bridge_ui_ready(state: State<'_, Arc<BridgeState>>, ready: bool) {
    state.ops.set_ready(ready);
}

/// The answer to a ping: the UI is alive, and this is what it works on.
#[tauri::command]
pub fn bridge_ui_beat(state: State<'_, Arc<BridgeState>>, ops: Vec<String>) {
    state.ops.heard(&ops);
}

/// What a look at the server brought.
#[tauri::command]
pub fn bridge_fresh(state: State<'_, Arc<BridgeState>>, news: FreshNews) {
    state.write().fresh.hear(&news, now_ms());
}

/// Push the current vault snapshot (vault root + per-file path/latest/lock), so
/// metadata endpoints resolve `?path=` and answer without waking the UI.
#[tauri::command]
pub fn bridge_set_snapshot(state: State<'_, Arc<BridgeState>>, snapshot: Snapshot) {
    // Merge (not blind replace): re-apply still-pending optimistic lock/version
    // overrides so a snapshot push racing a just-completed add-in checkout/checkin
    // can't revert it. Confirmed overrides are dropped inside apply_snapshot.
    state.apply_snapshot(snapshot);
    // Refresh the Explorer shell-extension cache so overlay icons / columns
    // track the vault without each shell handler hitting the HTTP API.
    state.write_shell_state();
}

/// How Helios looks and who is who, for the task pane.
#[tauri::command]
pub fn bridge_set_ui(state: State<'_, Arc<BridgeState>>, ui: UiInfo) {
    state.set_ui(ui);
}

/// The UI's reply to a forwarded blob op (`bridge://op`). `result` is whatever
/// the handler produced — `{ ok, error?, ... }`.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BridgeOpReply {
    pub id: String,
    #[serde(default)]
    pub result: Value,
}

/// Called by the UI after it runs a forwarded check-in / get-latest, to unblock
/// the waiting HTTP request.
#[tauri::command]
pub fn bridge_respond(state: State<'_, Arc<BridgeState>>, reply: BridgeOpReply) {
    state.ops.resolve(&reply.id, reply.result);
}

/// Is the SOLIDWORKS add-in currently connected? The frontend gates the
/// expensive vault-structure refresh on this so an idle session (no add-in)
/// stops re-pulling every file from Supabase on a timer.
#[tauri::command]
pub fn bridge_addin_active(state: State<'_, Arc<BridgeState>>) -> bool {
    state.addin_active()
}

/// The year of the SOLIDWORKS that runs, from the add-in.
#[tauri::command]
pub fn bridge_sw_year(state: State<'_, Arc<BridgeState>>) -> Option<u32> {
    state.sw_year()
}

/// What SOLIDWORKS holds unsaved, from the add-in. Empty without one.
#[tauri::command]
pub fn bridge_sw_docs(state: State<'_, Arc<BridgeState>>) -> Vec<SwDoc> {
    state.sw_docs()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_same_report_is_news_after_a_silence() {
        // Not through BridgeState: it holds the app handle, and a test binary that
        // links the app's dialogs does not start on Windows (it has no manifest).
        let d = vec![SwDoc { path: "C:/a".into(), dirty: true, ..Default::default() }];
        let was = (d.clone(), 1_000);
        assert!(!sw_docs_news(&was, &d, 1_000 + SW_DOCS_STALE_MS));
        assert!(sw_docs_news(&was, &d, 1_001 + SW_DOCS_STALE_MS));
        assert!(sw_docs_news(&was, &[], 1_000));
        assert!(sw_docs_stale(0, 1 + SW_DOCS_STALE_MS));
    }

    #[test]
    fn a_version_row_answers_for_a_minute_and_no_longer() {
        let mut c = VersionCache::default();
        assert!(c.get("f1", 1_000).is_none());
        c.put("f1", serde_json::json!({ "version_num": 7 }), 1_000);
        assert_eq!(c.get("f1", 1_000 + VERSION_CACHE_MS - 1).unwrap()["version_num"], 7);
        assert!(c.get("f1", 1_000 + VERSION_CACHE_MS).is_none(), "asked again after a minute");
        assert!(c.get("f2", 1_000).is_none(), "another file has its own row");
        // A file without a version is remembered as that, not asked every 4 s.
        c.put("f3", Value::Null, 1_000);
        assert_eq!(c.get("f3", 2_000), Some(Value::Null));
        // A check-in through the bridge made a newer version.
        c.forget("f1");
        assert!(c.get("f1", 1_001).is_none());
        c.clear();
        assert!(c.get("f3", 1_001).is_none());
    }

    #[test]
    fn a_server_that_never_answers_is_given_up_on() {
        // Not through BridgeState (see the_same_report_is_news_after_a_silence).
        // Takes the request and says nothing for far longer than the limit.
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/rest/v1/versions", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            let held = listener.accept();
            std::thread::sleep(std::time::Duration::from_secs(20));
            drop(held);
        });
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let client = http_client(std::time::Duration::from_millis(300));
        let err = rt
            .block_on(async { client.get(&url).send().await })
            .expect_err("no answer is an error, not a wait");
        assert!(err.is_timeout(), "{err}");
    }

    #[test]
    fn a_second_write_on_a_file_waits_for_the_first() {
        // Not through BridgeState (see the_same_report_is_news_after_a_silence).
        let set = BusySet::default();
        let first = claim_busy(&set, "f1", Work::default(), None);
        assert!(first.is_some());
        assert!(claim_busy(&set, "f1", Work::default(), None).is_none(), "one check-in of a file at a time");
        assert!(claim_busy(&set, "f2", Work::default(), None).is_some(), "another file is not held up");
        drop(first);
        assert!(claim_busy(&set, "f1", Work::default(), None).is_some(), "free again once the first is done");
    }

    #[test]
    fn unsaved_in_solidworks_is_matched_by_path_whatever_its_form() {
        let docs = vec![
            SwDoc { path: r"C:\Vault\SDM27\Part.SLDPRT".into(), dirty: true, ..Default::default() },
            SwDoc { path: "C:/Vault/SDM27/Clean.SLDPRT".into(), dirty: false, ..Default::default() },
        ];
        assert!(unsaved_among(&docs, "c:/vault/sdm27/part.sldprt"));
        assert!(!unsaved_among(&docs, "C:/Vault/SDM27/Clean.SLDPRT"));
        assert!(!unsaved_among(&docs, "C:/Vault/SDM27/Other.SLDPRT"));
    }

    #[test]
    fn sw_docs_are_bounded_ordered_and_unique() {
        let d = |p: &str| SwDoc { path: p.into(), dirty: true, ..Default::default() };
        let a = clean_sw_docs(vec![d("C:/b"), d(""), d("C:/a"), d("C:/b")]);
        assert_eq!(a, vec![d("C:/a"), d("C:/b")]);
        assert_eq!(clean_sw_docs((0..5000).map(|i| d(&format!("C:/{i:05}"))).collect()).len(), SW_DOCS_MAX);
    }

    #[test]
    fn a_copy_of_an_older_version_stays_in_its_folder() {
        let d = std::path::Path::new("C:/cache");
        let at = |n: &str| copy_dest(d, n, 4, "abcdef0123456789").to_string_lossy().replace('\\', "/");
        assert_eq!(at("Frame.SLDASM"), "C:/cache/abcdef012345/Frame (v4).SLDASM");
        assert_eq!(at("../../evil.SLDPRT"), "C:/cache/abcdef012345/.._.._evil (v4).SLDPRT");
        assert_eq!(at("noext"), "C:/cache/abcdef012345/noext (v4)");
    }

    #[test]
    fn a_hash_counts_only_for_the_file_it_was_read_from() {
        let mut c = HashCache::default();
        let t = UNIX_EPOCH + std::time::Duration::from_secs(1_000);
        c.put(r"C:\Vault\A.SLDPRT", 10, t, "abc".into());
        assert_eq!(c.get("c:/vault/a.sldprt", 10, t).as_deref(), Some("abc"));
        assert!(c.get("c:/vault/a.sldprt", 11, t).is_none());
        assert!(c.get("c:/vault/a.sldprt", 10, t + std::time::Duration::from_secs(1)).is_none());
    }

    #[test]
    fn a_lock_from_an_older_window_has_no_name_and_still_reads() {
        let l: LockInfo = serde_json::from_str(r#"{"userId":"u","byMe":false}"#).unwrap();
        assert_eq!((l.name, l.since), (None, None));
        // and an older add-in gets the shape it knows.
        let plain = LockInfo { user_id: "u".into(), by_me: true, ..Default::default() };
        assert_eq!(serde_json::to_string(&plain).unwrap(), r#"{"userId":"u","byMe":true}"#);
        // A name that arrives later is the same lock.
        assert!(lock_matches(&Some(plain.clone()), &Some(LockInfo { name: Some("Ann".into()), ..plain })));
    }

    fn sf(id: &str, path: &str, lock: Option<LockInfo>) -> SnapshotFile {
        SnapshotFile {
            file_id: id.into(),
            local_path: path.into(),
            name: path.rsplit(['/', '\\']).next().unwrap_or(path).into(),
            lock,
            ..Default::default()
        }
    }

    #[test]
    fn shell_state_maps_lock_to_state_by_normalized_path() {
        // Build straight from a Snapshot via the pure `build_shell_state` — no
        // BridgeState, no filesystem. Constructing a BridgeState would link the
        // bridge's reqwest/HTTP stack into the lib test binary, which on Windows
        // then can't launch as a bare test exe (STATUS_ENTRYPOINT_NOT_FOUND) and
        // fails `cargo test --workspace` for the whole crate.
        let snapshot = Snapshot {
            user_id: None, unread: Vec::new(), vault_root: Some("C:/Vault".into()),
            files: vec![
                sf("a", "C:/Vault/SDM26/Part.SLDPRT", Some(LockInfo { user_id: "me".into(), by_me: true, ..Default::default() })),
                sf("b", "C:\\Vault\\SDM26\\Other.SLDPRT", Some(LockInfo { user_id: "him".into(), by_me: false, ..Default::default() })),
                sf("c", "C:/Vault/SDM26/Free.SLDPRT", None),
            ],
        };

        let v = build_shell_state(&snapshot);
        let files = &v["files"];
        // Keys are normalized (backslash→/, lowercased) so the C# side matches.
        assert_eq!(files["c:/vault/sdm26/part.sldprt"]["state"], "out-me");
        assert!(files["c:/vault/sdm26/part.sldprt"]["by"].is_null()); // mine → no holder shown
        assert_eq!(files["c:/vault/sdm26/other.sldprt"]["state"], "out-other");
        assert_eq!(files["c:/vault/sdm26/other.sldprt"]["by"], "him");
        assert_eq!(files["c:/vault/sdm26/free.sldprt"]["state"], "available");
        assert_eq!(v["vaultRoot"], "C:/Vault");
    }

    #[test]
    fn addin_activity_window() {
        let idle = 90_000;
        // Never seen a request → not active.
        assert!(!is_active(0, 1_000_000, idle));
        // Seen recently → active.
        assert!(is_active(1_000_000, 1_000_000 + 30_000, idle));
        // Last request older than the window → idle again.
        assert!(!is_active(1_000_000, 1_000_000 + idle, idle));
        assert!(!is_active(1_000_000, 1_000_000 + idle + 1, idle));
    }

    #[test]
    fn lock_matches_equivalence() {
        let me = LockInfo { user_id: "me".into(), by_me: true, ..Default::default() };
        let me2 = LockInfo { user_id: "me".into(), by_me: true, ..Default::default() };
        let other = LockInfo { user_id: "him".into(), by_me: false, ..Default::default() };
        assert!(lock_matches(&None, &None));
        assert!(lock_matches(&Some(me.clone()), &Some(me2)));
        assert!(!lock_matches(&Some(me), &None));
        assert!(!lock_matches(&None, &Some(other.clone())));
        assert!(!lock_matches(
            &Some(LockInfo { user_id: "me".into(), by_me: true, ..Default::default() }),
            &Some(other)
        ));
    }

    #[test]
    fn snapshot_merge_preserves_unconfirmed_optimistic_lock() {
        // Drive `merge_snapshot` directly (no BridgeState — constructing one links
        // reqwest into the test binary, which on Windows can't launch as a bare
        // test exe). Simulates: bridge checkout marks f1 locked-by-me, then a
        // concurrent UI push still showing it unlocked must NOT revert the lock.
        let mut optimistic: HashMap<String, OptimisticOverride> = HashMap::new();
        optimistic.insert(
            "f1".into(),
            OptimisticOverride {
                lock: Some(Some(LockInfo { user_id: "me".into(), by_me: true, ..Default::default() })),
                latest_version_id: None,
                applied_ms: 1_000_000,
            },
        );

        // Stale UI push (still unlocked) — must be overridden back to locked-by-me.
        // All pushes here land inside the TTL window.
        let merged = merge_snapshot(
            Snapshot { user_id: None, unread: Vec::new(), vault_root: None, files: vec![sf("f1", "C:/v/a.SLDPRT", None)] },
            &mut optimistic,
            1_000_100,
        );
        assert_eq!(merged.files[0].lock.as_ref().map(|l| l.by_me), Some(true));
        assert_eq!(optimistic.len(), 1, "override stays until UI confirms");

        // UI catches up (now shows locked-by-me) — override confirmed + dropped.
        let merged = merge_snapshot(
            Snapshot {
                user_id: None, unread: Vec::new(), vault_root: None,
                files: vec![sf("f1", "C:/v/a.SLDPRT", Some(LockInfo { user_id: "me".into(), by_me: true, ..Default::default() }))],
            },
            &mut optimistic,
            1_000_200,
        );
        assert_eq!(merged.files[0].lock.as_ref().map(|l| l.by_me), Some(true));
        assert!(optimistic.is_empty(), "confirmed override is dropped");

        // A genuine later remote change (someone else takes it) now flows through.
        let merged = merge_snapshot(
            Snapshot {
                user_id: None, unread: Vec::new(), vault_root: None,
                files: vec![sf("f1", "C:/v/a.SLDPRT", Some(LockInfo { user_id: "him".into(), by_me: false, ..Default::default() }))],
            },
            &mut optimistic,
            1_000_300,
        );
        assert_eq!(
            merged.files[0].lock.as_ref().map(|l| l.user_id.clone()),
            Some("him".into())
        );
    }

    /// The forever-stale case: `/checkin` clears the lock optimistically, then a
    /// coworker checks the file out before the UI pushes. Every push now
    /// disagrees with the override, so without a TTL the bridge would keep
    /// re-clearing the lock and report the file available until app restart.
    #[test]
    fn never_confirmed_optimistic_override_expires() {
        let mut optimistic: HashMap<String, OptimisticOverride> = HashMap::new();
        optimistic.insert(
            "f1".into(),
            OptimisticOverride { lock: Some(None), latest_version_id: None, applied_ms: 1_000_000 },
        );
        let coworker = || Some(LockInfo { user_id: "him".into(), by_me: false, ..Default::default() });

        // Inside the TTL the override still wins (that's the race it exists for).
        let merged = merge_snapshot(
            Snapshot { user_id: None, unread: Vec::new(), vault_root: None, files: vec![sf("f1", "C:/v/a.SLDPRT", coworker())] },
            &mut optimistic,
            1_000_000 + OPTIMISTIC_TTL_MS - 1,
        );
        assert!(merged.files[0].lock.is_none());
        assert_eq!(optimistic.len(), 1);

        // Past the TTL it expires and the coworker's real lock shows through.
        let merged = merge_snapshot(
            Snapshot { user_id: None, unread: Vec::new(), vault_root: None, files: vec![sf("f1", "C:/v/a.SLDPRT", coworker())] },
            &mut optimistic,
            1_000_000 + OPTIMISTIC_TTL_MS,
        );
        assert_eq!(
            merged.files[0].lock.as_ref().map(|l| l.user_id.clone()),
            Some("him".into()),
            "expired override must stop hiding the real lock"
        );
        assert!(optimistic.is_empty(), "expired override is dropped");
    }

    /// Fields expire independently: a lock the UI has confirmed must not be
    /// resurrected on a later push just because the version pointer is still
    /// pending (an admin force-unlock would stay invisible).
    #[test]
    fn confirmed_lock_is_dropped_even_while_version_still_pending() {
        let mut optimistic: HashMap<String, OptimisticOverride> = HashMap::new();
        optimistic.insert(
            "f1".into(),
            OptimisticOverride {
                lock: Some(None),
                latest_version_id: Some("v2".into()),
                applied_ms: 1_000_000,
            },
        );

        // Push 1: lock agrees (both unlocked) → confirmed; version lags → pending.
        merge_snapshot(
            Snapshot { user_id: None, unread: Vec::new(), vault_root: None, files: vec![sf("f1", "C:/v/a.SLDPRT", None)] },
            &mut optimistic,
            1_000_100,
        );
        assert!(optimistic["f1"].lock.is_none(), "confirmed lock override cleared");
        assert_eq!(optimistic["f1"].latest_version_id.as_deref(), Some("v2"));

        // Push 2 (still inside the TTL): someone else now holds the lock — it
        // must flow through, not be re-cleared by the confirmed override.
        let merged = merge_snapshot(
            Snapshot {
                user_id: None, unread: Vec::new(), vault_root: None,
                files: vec![sf("f1", "C:/v/a.SLDPRT", Some(LockInfo { user_id: "him".into(), by_me: false, ..Default::default() }))],
            },
            &mut optimistic,
            1_000_200,
        );
        assert_eq!(
            merged.files[0].lock.as_ref().map(|l| l.user_id.clone()),
            Some("him".into())
        );
    }

    /// Ordinal (ASCII) case folding: U+212A KELVIN SIGN must NOT fold to `k`, or
    /// two paths NTFS treats as distinct collide and `file_by_path` can resolve
    /// a check-out to the wrong file.
    #[test]
    fn norm_path_folds_ascii_only() {
        assert_eq!(norm_path(r"C:\Vault\SDM26\Part.SLDPRT"), "c:/vault/sdm26/part.sldprt");
        assert_eq!(norm_path("C:/Vault/x/"), "c:/vault/x");
        let kelvin = "C:/Vault/\u{212A}elvin.sldprt";
        let latin_k = "C:/Vault/kelvin.sldprt";
        assert_ne!(norm_path(kelvin), norm_path(latin_k));
    }

    /// The path index resolves separator/case variants in O(1), keeps the FIRST
    /// file on a normalized-path collision (the old linear `find` semantics),
    /// and misses cleanly for untracked paths. Pure fns only — no BridgeState.
    #[test]
    fn path_index_lookup_matches_linear_find() {
        let snapshot = Snapshot {
            user_id: None, unread: Vec::new(), vault_root: Some("C:/Vault".into()),
            files: vec![
                sf("a", "C:/Vault/SDM26/Part.SLDPRT", None),
                sf("b", "C:\\Vault\\SDM26\\Other.SLDPRT", None),
                // Collides with "a" once normalized — "a" must win.
                sf("dup", "c:\\vault\\sdm26\\PART.sldprt", None),
            ],
        };
        let index = build_path_index(&snapshot);
        assert_eq!(index.len(), 2);
        let id = |p: &str| lookup_by_path(&snapshot, &index, p).map(|f| f.file_id.clone());
        assert_eq!(id(r"C:\Vault\SDM26\Part.SLDPRT"), Some("a".into()));
        assert_eq!(id("c:/vault/sdm26/other.sldprt/"), Some("b".into()));
        assert_eq!(id("C:/Vault/SDM26/Missing.SLDPRT"), None);
        // Every path agrees with the old linear scan.
        for f in &snapshot.files {
            let target = norm_path(&f.local_path);
            let linear = snapshot.files.iter().find(|g| norm_path(&g.local_path) == target);
            assert_eq!(
                lookup_by_path(&snapshot, &index, &f.local_path).map(|g| &g.file_id),
                linear.map(|g| &g.file_id)
            );
        }
    }

    /// A stale index (snapshot replaced without a rebuild) must never resolve to
    /// the wrong file: a mismatched slot falls back to the linear scan.
    #[test]
    fn path_index_stale_slot_falls_back_to_scan() {
        let old = Snapshot {
            user_id: None, unread: Vec::new(), vault_root: None,
            files: vec![sf("a", "C:/V/a.sldprt", None), sf("b", "C:/V/b.sldprt", None)],
        };
        let index = build_path_index(&old);
        let new = Snapshot {
            user_id: None, unread: Vec::new(), vault_root: None,
            files: vec![sf("b", "C:/V/b.sldprt", None), sf("a", "C:/V/a.sldprt", None)],
        };
        assert_eq!(lookup_by_path(&new, &index, "C:/V/a.sldprt").map(|f| f.file_id.as_str()), Some("a"));
        assert_eq!(lookup_by_path(&new, &index, "C:/V/b.sldprt").map(|f| f.file_id.as_str()), Some("b"));
    }

    #[test]
    fn reconnect_detection() {
        let idle = 90_000;
        // First request ever is a (re)connect — triggers the immediate snapshot.
        assert!(reconnected(0, 1_000_000, idle));
        // A steady stream of requests is NOT a reconnect each time.
        assert!(!reconnected(1_000_000, 1_000_000 + 30_000, idle));
        // Coming back after going idle IS a reconnect.
        assert!(reconnected(1_000_000, 1_000_000 + idle, idle));
        assert!(reconnected(1_000_000, 1_000_000 + 5 * idle, idle));
    }

    #[test]
    fn health_answers_while_a_share_does_not() {
        // The runtime the bridge is served on, with more stuck looks than it has workers.
        let rt = bridge_runtime().unwrap();
        let (go, wait) = std::sync::mpsc::channel::<()>();
        let wait = Arc::new(Mutex::new(wait));
        rt.block_on(async {
            for _ in 0..12 {
                let w = wait.clone();
                tokio::spawn(off_thread(move || {
                    let _ = w.lock().unwrap_or_else(|e| e.into_inner()).recv_timeout(std::time::Duration::from_secs(20));
                }));
            }
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
            let app = axum::Router::new().route("/health", axum::routing::get(|| async { "ok" }));
            let l = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
            let url = format!("http://{}/health", l.local_addr().unwrap());
            tokio::spawn(async move { axum::serve(l, app).await });
            let begun = std::time::Instant::now();
            let said = http_client(std::time::Duration::from_secs(5)).get(url).send().await.unwrap().text().await.unwrap();
            assert_eq!(said, "ok");
            assert!(begun.elapsed() < std::time::Duration::from_secs(5), "{:?}", begun.elapsed());
        });
        drop(go);
        rt.shutdown_timeout(std::time::Duration::from_secs(2));
    }

    fn person(id: &str) -> Session {
        Session { supabase_url: String::new(), anon_key: String::new(), access_token: "t".into(), user_id: id.into(), display_name: None, email: None }
    }

    #[test]
    fn nothing_is_known_before_a_list_of_this_person_came() {
        let mut i = Inner::default();
        assert!(!i.ready(), "nobody is signed in");
        i.session = Some(person("a"));
        assert!(!i.ready(), "no list yet");
        i.snapshot = Snapshot { vault_root: Some("C:/H".into()), files: Vec::new(), user_id: Some("a".into()), unread: Vec::new() };
        assert!(i.ready());
        // Somebody else: what the last one had checked out is not theirs.
        i.session = Some(person("b"));
        assert!(!i.ready(), "a list of somebody else");
        i.optimistic.insert("f".into(), OptimisticOverride::default());
        i.forget_person();
        assert!(i.snapshot.files.is_empty() && i.optimistic.is_empty() && i.path_index.is_empty() && i.snapshot.vault_root.is_none());
    }

    #[test]
    fn how_fresh_it_is_counts_by_this_clock() {
        let mut f = Fresh::default();
        f.hear(&FreshNews { server_ok: Some(false), error: Some("no route".into()), ..Default::default() }, 10);
        assert_eq!((f.locks_at, f.server_ok, f.error.as_deref()), (None, Some(false), Some("no route")));
        f.hear(&FreshNews { locks: true, server_ok: Some(true), ..Default::default() }, 20);
        assert_eq!((f.locks_at, f.files_at, f.error.clone()), (Some(20), None, None));
        f.hear(&FreshNews { locks: true, took_ms: 5, server_ok: Some(true), ..Default::default() }, 25);
        assert_eq!(f.locks_at, Some(20), "as old as its beginning");
        f.hear(&FreshNews { server_ok: Some(false), offline: true, ..Default::default() }, 30);
        assert_eq!((f.locks_at, f.offline), (Some(20), true), "what was read stays as old as it is");
    }

    #[test]
    fn leaving_waits_for_a_write_and_not_for_ever() {
        let set = BusySet::default();
        let b = std::time::Instant::now();
        wait_idle(&set, std::time::Duration::from_secs(5));
        assert!(b.elapsed() < std::time::Duration::from_secs(2), "nothing to wait for");
        let held = claim_busy(&set, "f1", Work::default(), None);
        wait_idle(&set, std::time::Duration::from_millis(250));
        assert!(b.elapsed() >= std::time::Duration::from_millis(250), "waited");
        let s = set.clone();
        let t = std::thread::spawn(move || wait_idle(&s, std::time::Duration::from_secs(60)));
        drop(held);
        t.join().unwrap();
        assert!(b.elapsed() < std::time::Duration::from_secs(30), "over as soon as it is done");
    }
}
