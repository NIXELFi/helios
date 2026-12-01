//! The endpoints themselves, against a server that is not Supabase and a window that is
//! not there. `cargo test --features bridge-e2e`: they hold a `BridgeState`, and a test
//! binary that links the app starts on Windows only with a manifest beside it.

use super::*;
use crate::bridge::{LockInfo, Session, Snapshot, SnapshotFile};
use serde_json::Value;
use std::sync::Mutex;

type Reply = Option<(u16, Value)>;
type Serve = Box<dyn Fn(&str, &str) -> Reply + Send + Sync>;

struct Asked {
    method: String,
    url: String,
    bytes: usize,
}

struct World {
    state: Arc<BridgeState>,
    asked: Arc<Mutex<Vec<Asked>>>,
    events: Arc<Mutex<Vec<(String, Value)>>>,
    dir: std::path::PathBuf,
}

impl World {
    fn asked(&self, what: &str) -> usize {
        self.asked.lock().unwrap().iter().filter(|a| format!("{} {}", a.method, a.url).contains(what)).count()
    }
    fn said(&self, event: &str) -> usize {
        self.events.lock().unwrap().iter().filter(|(e, _)| e == event).count()
    }
    fn path(&self, name: &str) -> String {
        self.dir.join("CAR1").join(name).to_string_lossy().replace('\\', "/")
    }
    fn write(&self, name: &str, bytes: &[u8], readonly: bool) -> String {
        let p = self.path(name);
        std::fs::create_dir_all(self.dir.join("CAR1")).unwrap();
        let _ = crate::commands::set_readonly::set_path_readonly(p.clone(), false);
        std::fs::write(&p, bytes).unwrap();
        crate::commands::set_readonly::set_path_readonly(p.clone(), readonly).unwrap();
        p
    }
    fn readonly(&self, name: &str) -> bool {
        std::fs::metadata(self.path(name)).unwrap().permissions().readonly()
    }
}

impl Drop for World {
    fn drop(&mut self) {
        for e in std::fs::read_dir(self.dir.join("CAR1")).into_iter().flatten().flatten() {
            let _ = crate::commands::set_readonly::set_path_readonly(e.path().to_string_lossy().into(), false);
        }
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

fn sha(b: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(b).iter().map(|x| format!("{x:02x}")).collect()
}

const NEW: &[u8] = b"the newest bytes";
const OLD: &[u8] = b"older";

fn v5() -> Value {
    json!([{ "id": "ver-5", "version_num": 5, "sha256": sha(NEW), "author_id": "u-ann", "comment": "wider", "created_at": "2026-12-01T10:00:00Z", "size_bytes": 10, "revision": 1 }])
}

/// `serve`: the server's answer to a method and a path with its query. None: the line is cut.
/// The window writes NEW for a download.
async fn world(name: &str, mine: bool, serve: Serve) -> World {
    let dir = std::env::temp_dir().join(format!("helios-e2e-{name}-{}", std::process::id()));
    let asked: Arc<Mutex<Vec<Asked>>> = Default::default();
    let events: Arc<Mutex<Vec<(String, Value)>>> = Default::default();
    let l = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let url = format!("http://{}", l.local_addr().unwrap());
    let (log, serve) = (asked.clone(), Arc::new(serve));
    tokio::spawn(async move {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        loop {
            let Ok((mut s, _)) = l.accept().await else { return };
            let (log, serve) = (log.clone(), serve.clone());
            tokio::spawn(async move {
                let mut text = Vec::new();
                let mut buf = [0u8; 8192];
                loop {
                    let Ok(n) = s.read(&mut buf).await else { return };
                    if n == 0 {
                        return;
                    }
                    text.extend_from_slice(&buf[..n]);
                    let t = String::from_utf8_lossy(&text).to_string();
                    let Some(end) = t.find("\r\n\r\n") else { continue };
                    let len = t[..end].lines().find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").and_then(|v| v.trim().parse::<usize>().ok())).unwrap_or(0);
                    if text.len() < end + 4 + len {
                        continue;
                    }
                    let mut first = t.lines().next().unwrap_or("").split(' ');
                    let (m, u) = (first.next().unwrap_or("").to_string(), first.next().unwrap_or("").to_string());
                    let reply = serve(&m, &u);
                    let body = reply.as_ref().map(|r| r.1.to_string()).unwrap_or_default();
                    log.lock().unwrap().push(Asked { method: m, url: u, bytes: body.len() });
                    if let Some((status, _)) = reply {
                        let _ = s.write_all(format!("HTTP/1.1 {status} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).as_bytes()).await;
                    }
                    return;
                }
            });
        }
    });
    let state = Arc::new(BridgeState::new());
    let (heard, weak) = (events.clone(), Arc::downgrade(&state));
    *state.ear.lock().unwrap() = Some(Box::new(move |event: &str, p: &Value| {
        heard.lock().unwrap().push((event.to_string(), p.clone()));
        if event != "bridge://op" {
            return;
        }
        let (Some(st), Some(id)) = (weak.upgrade(), p["id"].as_str()) else { return };
        if let Some(to) = p["destPath"].as_str() {
            let _ = crate::commands::set_readonly::set_path_readonly(to.to_string(), false);
            std::fs::create_dir_all(std::path::Path::new(to).parent().unwrap()).unwrap();
            std::fs::write(to, NEW).unwrap();
        }
        st.ops.resolve(id, json!({ "ok": true }));
    }));
    state.ops.set_ready(true);
    let w = World { state, asked, events, dir };
    let f = |n: &str| SnapshotFile {
        file_id: n.into(),
        local_path: w.path(n),
        name: n.into(),
        vault_name: Some("CAR1".into()),
        vault_id: Some("v1".into()),
        latest_version_id: Some("ver-5".into()),
        lock: mine.then(|| LockInfo { user_id: "me".into(), by_me: true, ..Default::default() }),
        ..Default::default()
    };
    {
        let mut i = w.state.write();
        i.session = Some(Session { supabase_url: url, anon_key: "k".into(), access_token: "t".into(), user_id: "me".into(), display_name: None, email: None });
    }
    let root = w.dir.to_string_lossy().replace('\\', "/");
    w.state.apply_snapshot(Snapshot { vault_root: Some(root), files: vec![f("Tab.SLDPRT"), f("Rib.SLDPRT")], user_id: Some("me".into()), ..Default::default() });
    w
}

fn run<F: Future>(f: F) -> F::Output {
    tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap().block_on(f)
}

async fn body(r: Response) -> (u16, Value) {
    let s = r.status().as_u16();
    let b = axum::body::to_bytes(r.into_body(), 1 << 20).await.unwrap();
    (s, serde_json::from_slice(&b).unwrap_or(Value::Null))
}

fn newest(m: &str, u: &str) -> Reply {
    if m == "GET" && u.contains("/rest/v1/versions") {
        return Some((200, v5()));
    }
    if m == "POST" && u.contains("/rest/v1/locks") {
        return Some((201, json!([{ "id": "l1" }])));
    }
    Some((200, Value::Null))
}

fn at<T: From<PathIn>>(p: &str) -> T {
    T::from(PathIn(p.into()))
}
struct PathIn(String);
impl From<PathIn> for Query<PathQuery> {
    fn from(p: PathIn) -> Self {
        Query(PathQuery { path: p.0 })
    }
}

#[test]
fn a_check_out_says_that_the_document_has_to_be_read_again() {
    run(async {
        let w = world("reload", false, Box::new(newest)).await;
        let p = w.write("Tab.SLDPRT", NEW, true);
        // A Get put the newest there, and SOLIDWORKS may hold the older one.
        w.state.owe_reload(&p);
        let (s, b) = body(checkout_work(w.state.clone(), p.clone()).await).await;
        assert_eq!((s, &b["ok"], &b["fetched"]), (200, &json!(true), &json!(false)), "{b}");
        assert_eq!(b["reload"], json!(true), "{b}");
        assert!(!w.readonly("Tab.SLDPRT"));
    });
}

#[test]
fn an_older_copy_is_fetched_then_locked_then_writable() {
    run(async {
        let w = world("fetch", false, Box::new(newest)).await;
        let p = w.write("Tab.SLDPRT", OLD, true);
        let (s, b) = body(checkout_work(w.state.clone(), p.clone()).await).await;
        assert_eq!((s, &b["fetched"]), (200, &json!(true)), "{b}");
        assert_eq!(std::fs::read(&p).unwrap(), NEW);
        assert!(!w.readonly("Tab.SLDPRT"));
        assert_eq!(w.asked("POST /rest/v1/locks"), 1);
    });
}

#[test]
fn a_lock_insert_that_was_not_answered_leaves_the_copy_and_asks_for_the_locks() {
    run(async {
        let w = world("insert", false, Box::new(|m, u| if m == "POST" && u.contains("/locks") { None } else { newest(m, u) })).await;
        let p = w.write("Tab.SLDPRT", OLD, true);
        let (_, b) = body(checkout_work(w.state.clone(), p.clone()).await).await;
        assert_eq!(b["code"], json!("unknown"), "{b}");
        // It may be theirs: read-only, their own check-out would look like a clean copy.
        assert!(!w.readonly("Tab.SLDPRT"), "made read-only although the lock may be theirs");
        assert!(w.state.take_reload(&p), "SOLIDWORKS may still hold the older one");
        assert_eq!(w.said("bridge://refresh-locks"), 1, "nobody looks at the locks again");
    });
}

#[test]
fn a_refused_lock_makes_a_fetched_copy_a_clean_one_again() {
    run(async {
        let w = world("refused", false, Box::new(|m, u| if m == "POST" && u.contains("/locks") { Some((409, json!({ "message": "taken" }))) } else { newest(m, u) })).await;
        w.write("Tab.SLDPRT", OLD, true);
        let (s, _) = body(checkout_work(w.state.clone(), w.path("Tab.SLDPRT")).await).await;
        assert_eq!(s, 409);
        assert!(w.readonly("Tab.SLDPRT"));
        assert_eq!(w.said("bridge://refresh-locks"), 0);
    });
}

#[test]
fn a_cancel_that_was_not_answered_asks_for_the_locks() {
    run(async {
        let w = world("cancel", true, Box::new(|m, u| if u.contains("pdm_cancel_checkout") { None } else { newest(m, u) })).await;
        let p = w.write("Tab.SLDPRT", NEW, false);
        let (_, b) = body(cancel_work(w.state.clone(), p, false, false).await).await;
        assert_eq!(b["code"], json!("unknown"), "{b}");
        assert_eq!(w.said("bridge://refresh-locks"), 1);
        assert!(!w.readonly("Tab.SLDPRT"));
    });
}

#[test]
fn a_cancel_restores_only_when_told_to() {
    run(async {
        let w = world("restore", true, Box::new(newest)).await;
        let p = w.write("Tab.SLDPRT", b"my own work", false);
        let (s, b) = body(cancel_work(w.state.clone(), p.clone(), false, false).await).await;
        assert_eq!((s, &b["code"]), (409, &json!("local_changes")));
        // Only asked: nothing is done.
        let (s, b) = body(cancel_work(w.state.clone(), p.clone(), true, true).await).await;
        assert_eq!((s, &b["checked"]), (200, &json!(true)));
        assert_eq!(std::fs::read(&p).unwrap(), b"my own work");
        let (s, _) = body(cancel_work(w.state.clone(), p.clone(), true, false).await).await;
        assert_eq!(s, 200);
        assert_eq!(std::fs::read(&p).unwrap(), NEW);
        assert!(w.readonly("Tab.SLDPRT"));
        assert_eq!(w.asked("pdm_cancel_checkout"), 1);
    });
}

#[test]
fn a_get_replaces_a_clean_copy_and_never_a_writable_one() {
    run(async {
        let w = world("get", false, Box::new(newest)).await;
        let p = w.write("Tab.SLDPRT", b"my own work", false);
        let (s, b) = body(get_latest_work(w.state.clone(), PathBody { path: p.clone() }).await).await;
        assert_eq!((s, &b["code"]), (409, &json!("dirty_local_copy")));
        assert_eq!(std::fs::read(&p).unwrap(), b"my own work");
        w.write("Tab.SLDPRT", OLD, true);
        let (s, _) = body(get_latest_work(w.state.clone(), PathBody { path: p.clone() }).await).await;
        assert_eq!(s, 200);
        assert_eq!(std::fs::read(&p).unwrap(), NEW);
        assert!(w.readonly("Tab.SLDPRT"));
        assert!(w.state.take_reload(&p), "SOLIDWORKS may hold the older one");
    });
}

#[test]
fn the_versions_of_a_file_are_asked_for_once_and_by_column() {
    run(async {
        let w = world("versions", false, Box::new(newest)).await;
        let p = w.write("Tab.SLDPRT", NEW, true);
        let q = || at::<Query<PathQuery>>(&p);
        let (s, b) = body(versions(State(w.state.clone()), q()).await).await;
        assert_eq!((s, &b["versions"][0]["version_num"]), (200, &json!(5)), "{b}");
        assert_eq!(b["versions"][0]["author"], Value::Null, "the names are on their way");
        // The names came: said from what is known, not asked for again.
        w.state.set_ui(crate::bridge::UiInfo { people: [("u-ann".to_string(), "Ann Lee".to_string())].into(), ..Default::default() });
        for _ in 0..20 {
            let (_, b) = body(versions(State(w.state.clone()), q()).await).await;
            assert_eq!(b["versions"][0]["author"], json!("Ann Lee"));
        }
        let u = w.asked.lock().unwrap().iter().filter(|a| a.url.contains("/versions")).map(|a| a.url.clone()).collect::<Vec<_>>();
        assert_eq!(u.len(), 1, "asked {} times", u.len());
        assert!(!u[0].contains("select=*") && !u[0].contains("properties"), "{}", u[0]);
        // A newer one is another list.
        w.state.set_latest_version_id("Tab.SLDPRT", "ver-6");
        let _ = versions(State(w.state.clone()), q()).await;
        assert_eq!(w.asked("/rest/v1/versions"), 2);
    });
}

#[test]
fn what_uses_what_is_asked_for_once_per_version() {
    run(async {
        let w = world("refs", false, Box::new(|m, u| if u.contains("/refs") { Some((200, json!([]))) } else { newest(m, u) })).await;
        let p = w.write("Tab.SLDPRT", NEW, true);
        for _ in 0..10 {
            let (s, _) = body(refs(State(w.state.clone()), at(&p)).await).await;
            assert_eq!(s, 200);
        }
        assert!(w.asked("/rest/v1/refs") <= 2, "asked {} times", w.asked("/rest/v1/refs"));
        w.state.set_latest_version_id("Tab.SLDPRT", "ver-6");
        let _ = refs(State(w.state.clone()), at(&p)).await;
        assert!(w.asked("/rest/v1/refs") >= 3);
    });
}

#[test]
fn the_teams_check_ins_are_kept_for_minutes() {
    run(async {
        let w = world("recent", false, Box::new(newest)).await;
        let _ = recent(State(w.state.clone())).await;
        w.state.recent.lock().unwrap().1 -= 4 * 60_000;
        let _ = recent(State(w.state.clone())).await;
        assert_eq!(w.asked("/rest/v1/versions"), 1, "asked again after four minutes");
        w.state.recent.lock().unwrap().1 -= 10 * 60_000;
        let _ = recent(State(w.state.clone())).await;
        assert_eq!(w.asked("/rest/v1/versions"), 2);
    });
}

#[test]
fn a_sign_in_that_ran_out_is_over_with_the_next_answer() {
    run(async {
        let w = world("signin", false, Box::new(newest)).await;
        let p = w.write("Tab.SLDPRT", NEW, true);
        w.state.write().sign_in_ran_out = true;
        let (s, _) = body(versions(State(w.state.clone()), at(&p)).await).await;
        assert_eq!(s, 200);
        assert!(!w.state.read().sign_in_ran_out, "still said to have run out");
    });
}

#[test]
fn a_vault_that_could_not_be_read_is_not_known_and_the_rest_is() {
    run(async {
        let w = world("unread", false, Box::new(newest)).await;
        let p = w.write("Tab.SLDPRT", NEW, true);
        let mut snap = w.state.read().snapshot.clone();
        snap.unread = vec!["CAR2".into()];
        w.state.apply_snapshot(snap);
        let other = w.dir.join("CAR2").join("Hub.SLDPRT").to_string_lossy().to_string();
        let (s, b) = body(status(State(w.state.clone()), at(&other)).await).await;
        assert_eq!((s, &b["code"]), (503, &json!("vault_not_read")), "{b}");
        let (_, b) = body(status(State(w.state.clone()), at(&p)).await).await;
        assert_eq!(b["tracked"], json!(true));
        let free = w.dir.join("CAR1").join("Mine.SLDPRT").to_string_lossy().to_string();
        let (_, b) = body(status(State(w.state.clone()), at(&free)).await).await;
        assert_eq!(b["tracked"], json!(false));
        let (_, b) = body(status_batch(State(w.state.clone()), Json(BatchBody { paths: vec![other.clone(), p] })).await).await;
        assert_eq!((&b["items"][0]["unread"], &b["items"][0]["tracked"], &b["items"][1]["tracked"]), (&json!(true), &Value::Null, &json!(true)), "{b}");
        let (s, b) = body(add_work(w.state.clone(), other).await).await;
        assert_eq!((s, &b["code"]), (503, &json!("vault_not_read")), "{b}");
    });
}

#[test]
fn the_year_of_the_solidworks_that_runs_is_kept_while_it_reports() {
    run(async {
        let w = world("year", false, Box::new(newest)).await;
        assert_eq!(w.state.sw_year(), None);
        let body = |t: &str| serde_json::from_str::<super::super::SwDocsBody>(t).unwrap();
        let _ = sw_docs(State(w.state.clone()), Json(body(r#"{"docs":[],"year":2025}"#))).await;
        assert_eq!(w.state.sw_year(), Some(2025));
        // An older add-in, and nonsense.
        let _ = sw_docs(State(w.state.clone()), Json(body(r#"{"docs":[]}"#))).await;
        assert_eq!(w.state.sw_year(), None);
        let _ = sw_docs(State(w.state.clone()), Json(body(r#"{"docs":[],"year":3}"#))).await;
        assert_eq!(w.state.sw_year(), None);
    });
}

/// Not a check: what the bridge asks of the server in an hour, by what the pane asks of it
/// (one `/status` per poll of 4 s; `/versions` and `/refs` per document; `/recent` at home).
/// Moves the clock of the whole process, so alone: `--ignored what_an_hour_costs --nocapture`.
#[test]
#[ignore]
fn what_an_hour_costs() {
    run(async {
        let rows = |n: i64| {
            json!((1..=n).rev().map(|i| json!({ "id": format!("0b6f2f0e-7c1e-4f0e-9a55-{i:012}"), "file_id": "6a1f2f0e-7c1e-4f0e-9a55-000000000000", "version_num": i, "sha256": sha(NEW), "revision": 1,
                "author_id": "2c6f2f0e-7c1e-4f0e-9a55-000000000000", "comment": "Moved the boss 2 mm so the hose clears", "created_at": "2026-12-01T10:00:00.000000+00:00", "size_bytes": 4_200_000 })).collect::<Vec<_>>())
        };
        let refs40 = json!((0..40).map(|i| json!({ "child_path_hint": format!("C:/Helios/CAR1/Chassis/Part {i}.SLDPRT"), "child_file_id": "6a1f2f0e-7c1e-4f0e-9a55-000000000000" })).collect::<Vec<_>>());
        for (what, docs, every, home, old) in [("idle, a part open, 3.9.1", 1, 900, false, true), ("idle, a part open, now", 1, 900, false, false), ("nothing open, 3.9.1", 0, 900, false, true), ("nothing open, home on show, now", 0, 900, true, false), ("working, another of 10 documents every 2 min, 3.9.1", 10, 30, false, true), ("working, another of 10 documents every 2 min, now", 10, 30, false, false)] {
            let refs40 = refs40.clone();
            let w = world("hour", false, Box::new(move |m, u| {
                if u.contains("/refs") { return Some((200, refs40.clone())); }
                if u.contains("order=created_at") { return Some((200, rows(80))); }
                if u.contains("/versions") { return Some((200, rows(if u.contains("limit=1") { 1 } else { 12 }))); }
                newest(m, u)
            })).await;
            let mut snap = w.state.read().snapshot.clone();
            snap.files = (0..docs.max(1)).map(|i| SnapshotFile { file_id: format!("f{i}"), local_path: w.path(&format!("P{i}.SLDPRT")), name: format!("P{i}.SLDPRT"), latest_version_id: Some("0b6f".into()), ..Default::default() }).collect();
            w.state.apply_snapshot(snap);
            let mut doc = usize::MAX;
            for tick in 0..900usize {
                super::super::LATER_MS.fetch_add(4_000, std::sync::atomic::Ordering::Relaxed);
                if docs > 0 {
                    let now = (tick / every) % docs;
                    let p = w.path(&format!("P{now}.SLDPRT"));
                    let _ = status(State(w.state.clone()), at(&p)).await;
                    if now != doc && !old {
                        let _ = versions(State(w.state.clone()), at(&p)).await;
                        let _ = refs(State(w.state.clone()), at(&p)).await;
                    }
                    doc = now;
                }
                if home && tick % 150 == 0 {
                    let _ = recent(State(w.state.clone())).await;
                }
            }
            let a = w.asked.lock().unwrap();
            println!("{what}: {} requests, {:.1} KB of answers", a.len(), a.iter().map(|x| x.bytes).sum::<usize>() as f64 / 1024.0);
        }
    });
}
