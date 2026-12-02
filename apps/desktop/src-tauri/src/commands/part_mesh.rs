//! The display mesh inside a part or assembly in the vault working copy, as one
//! binary buffer for the 3D stage (`crates/sw-mesh`, `src/next/part3d`).
//!
//! Read only and local, with the same rules as `part_preview`: the file must be
//! a regular file inside the vault folder, the cache key is the sha256 computed
//! here from the bytes that were decoded, and nothing is written next to the
//! file. The whole file is read into memory and closed before decoding starts,
//! so SolidWorks is never kept from saving it.
//!
//! Reply: 64 bytes of lower case hex sha256 (of the bytes the answer is about),
//! then an `HM3D` buffer. A file with nothing to show gives a buffer whose
//! header says why; that answer is cached too. An empty reply from
//! `cached_part_mesh` means never seen here.

use std::fs;
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::SystemTime;

use sw_mesh::view::Mask;
use sw_mesh::{Detail, Kind, Limits, Model, Status};
use tauri::ipc::Response;
use tauri::Manager;

use super::sha256::Sha256;

/// Cache ceiling. A median part is 100 KB, the whole car about 11 MB (fast) and
/// 38 MB (fine).
const CACHE_MAX_BYTES: u64 = 1024 * 1024 * 1024;
/// Larger results are shown and not kept.
const ENTRY_MAX_BYTES: u64 = 192 * 1024 * 1024;
/// Files decoded at once. Each holds its file and its triangles in memory.
const MAX_PARALLEL: usize = 2;
const EXTENSIONS: [&str; 2] = ["sldprt", "sldasm"];

fn parse_detail(s: Option<&str>) -> Result<Detail, String> {
    match s {
        None | Some("fast") => Ok(Detail::Fast),
        Some("fine") => Ok(Detail::Fine),
        Some(other) => Err(format!("unknown mesh detail: {other}")),
    }
}

fn suffix(d: Detail) -> &'static str {
    match d {
        Detail::Fast => "fast",
        Detail::Fine => "fine",
    }
}

// ---------------------------------------------------------------- path safety

/// Resolve `path` to a real part or assembly inside `root`, or say why not.
/// Same checks, same order as `part_preview::resolve_in_root`.
fn resolve_in_root(root: &str, path: &str) -> Result<PathBuf, String> {
    let lmeta = fs::symlink_metadata(path).map_err(|e| format!("stat {path}: {e}"))?;
    if lmeta.file_type().is_symlink() {
        return Err(format!("refusing to operate on a symlink: {path}"));
    }
    if !lmeta.is_file() {
        return Err(format!("not a file: {path}"));
    }
    let root_c = fs::canonicalize(root).map_err(|e| format!("resolve {root}: {e}"))?;
    // "/" or a bare drive would make the check below meaningless.
    if !root_c.components().any(|c| matches!(c, Component::Normal(_))) {
        return Err("the vault folder cannot be a whole drive".into());
    }
    let file = fs::canonicalize(path).map_err(|e| format!("resolve {path}: {e}"))?;
    if !file.starts_with(&root_c) {
        return Err(format!("outside the vault folder: {path}"));
    }
    let ext = file.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    if !EXTENSIONS.contains(&ext.as_str()) {
        return Err(format!("not a SolidWorks part or assembly: {path}"));
    }
    Ok(file)
}

fn normalize_sha(sha256: Option<String>) -> Result<Option<String>, String> {
    match sha256 {
        None => Ok(None),
        Some(s) if s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()) => Ok(Some(s.to_ascii_lowercase())),
        Some(_) => Err("not a sha256".into()),
    }
}

// ---------------------------------------------------------------------- cache

fn entry_path(cache: &Path, sha: &str, detail: Detail) -> PathBuf {
    cache.join(&sha[..2]).join(format!("{sha}.{}", suffix(detail)))
}

fn load_entry(cache: &Path, sha: &str, detail: Detail) -> Option<Vec<u8>> {
    let path = entry_path(cache, sha, detail);
    let mut file = fs::File::open(&path).ok()?;
    let len = file.metadata().ok()?.len();
    if len > ENTRY_MAX_BYTES {
        return None;
    }
    let mut bytes = Vec::with_capacity(len as usize);
    file.read_to_end(&mut bytes).ok()?;
    // The last 8 bytes are the length, so a half written file is a miss.
    let body = bytes.len().checked_sub(8)?;
    if bytes[body..] != (body as u64).to_le_bytes() || !sw_mesh::pack::looks_whole(&bytes[..body]) {
        return None;
    }
    bytes.truncate(body);
    // Last use, for eviction. Best effort.
    if let Ok(f) = fs::OpenOptions::new().append(true).open(&path) {
        let _ = f.set_modified(SystemTime::now());
    }
    Some(bytes)
}

/// Write then rename, so a reader never sees half a file.
fn store_entry(cache: &Path, sha: &str, detail: Detail, mesh: &[u8]) -> std::io::Result<u64> {
    let total = mesh.len() as u64 + 8;
    if total > ENTRY_MAX_BYTES {
        return Ok(0);
    }
    let path = entry_path(cache, sha, detail);
    let dir = path.parent().unwrap_or(cache);
    fs::create_dir_all(dir)?;
    let temp = dir.join(format!("{}.tmp", uuid::Uuid::new_v4()));
    let write = || -> std::io::Result<()> {
        use std::io::Write;
        let mut f = fs::File::create(&temp)?;
        f.write_all(mesh)?;
        f.write_all(&(mesh.len() as u64).to_le_bytes())
    };
    let done = write().and_then(|()| fs::rename(&temp, &path));
    if done.is_err() {
        let _ = fs::remove_file(&temp);
    }
    done.map(|()| total)
}

/// Delete the least recently used entries until the cache is under 80 percent
/// of `max`. Returns the size afterwards.
fn evict(cache: &Path, max: u64) -> u64 {
    let mut files: Vec<(SystemTime, u64, PathBuf)> = Vec::new();
    let mut total = 0u64;
    for shard in fs::read_dir(cache).into_iter().flatten().flatten() {
        if !shard.file_type().map(|t| t.is_dir()).unwrap_or(false) {
            continue;
        }
        for f in fs::read_dir(shard.path()).into_iter().flatten().flatten() {
            let Ok(m) = f.metadata() else { continue };
            if m.is_file() {
                total += m.len();
                files.push((m.modified().unwrap_or(SystemTime::UNIX_EPOCH), m.len(), f.path()));
            }
        }
    }
    if total > max {
        files.sort();
        for (_, len, path) in files {
            if total <= max / 5 * 4 {
                break;
            }
            if fs::remove_file(&path).is_ok() {
                total -= len;
            }
        }
    }
    total
}

/// Bytes believed to be in the cache; `None` until it has been measured once.
static CACHE_BYTES: Mutex<Option<u64>> = Mutex::new(None);

fn account(cache: &Path, added: u64, max: u64) {
    let mut held = CACHE_BYTES.lock().unwrap_or_else(|e| e.into_inner());
    let total = match *held {
        Some(n) => n + added,
        None => evict(cache, max),
    };
    *held = Some(if total > max { evict(cache, max) } else { total });
}

// ------------------------------------------------------------------- decoding

/// A few threads of our own, so decoding a car never takes every core from
/// SolidWorks.
fn pool() -> Option<&'static rayon::ThreadPool> {
    static POOL: OnceLock<Option<rayon::ThreadPool>> = OnceLock::new();
    POOL.get_or_init(|| {
        let cores = std::thread::available_parallelism().map_or(2, |n| n.get());
        rayon::ThreadPoolBuilder::new()
            .num_threads((cores / 2).clamp(1, 4))
            .thread_name(|i| format!("sw-mesh-{i}"))
            .build()
            .ok()
    })
    .as_ref()
}

/// File bytes to buffer. Takes the bytes so they are freed before decimation.
fn make_mesh(bytes: Vec<u8>, detail: Detail, limits: &Limits) -> Vec<u8> {
    let run = move || {
        let mut model = sw_mesh::decode(&bytes, limits);
        drop(bytes);
        // The saved picture tells which way round to show it.
        let png = model.preview_png.take();
        let picture = png.and_then(|p| pdm_sw_parser::preview_image::trim_preview(&p, false));
        let outline = picture.as_ref().filter(|p| p.kind == pdm_sw_parser::preview_image::PreviewKind::Cutout).map(|p| {
            let on: Vec<bool> = p.rgba.chunks_exact(4).map(|c| c[3] > 100).collect();
            (p.width as usize, p.height as usize, on, p.rgba.as_slice())
        });
        let mask = outline.as_ref().map(|(width, height, on, rgba)| Mask { width: *width, height: *height, on, rgba: Some(rgba) });
        let view = sw_mesh::view::choose(&model, mask.as_ref());
        sw_mesh::pack(model, &view, limits, detail).bytes
    };
    match pool() {
        Some(p) => p.install(run),
        None => run(),
    }
}

fn too_large(detail: Detail, limits: &Limits) -> Vec<u8> {
    let m = Model::without(Kind::Part, Status::TooLarge);
    let view = sw_mesh::view::choose(&m, None);
    sw_mesh::pack(m, &view, limits, detail).bytes
}

fn hex(d: &[u8]) -> String {
    d.iter().map(|b| format!("{b:02x}")).collect()
}

#[derive(Debug, PartialEq)]
struct Reply {
    sha256: String,
    mesh: Vec<u8>,
}

impl Reply {
    fn into_bytes(self) -> Vec<u8> {
        let mut out = Vec::with_capacity(64 + self.mesh.len());
        out.extend_from_slice(self.sha256.as_bytes());
        out.resize(64, b'0');
        out.extend_from_slice(&self.mesh);
        out
    }
}

struct Config<'a> {
    cache: &'a Path,
    max_cache: u64,
    limits: Limits,
}

fn mesh_for_file(c: &Config<'_>, root: &str, path: &str, wanted: Option<&str>, detail: Detail) -> Result<Reply, String> {
    let file_path = resolve_in_root(root, path)?;
    if let Some(sha) = wanted {
        if let Some(mesh) = load_entry(c.cache, sha, detail) {
            return Ok(Reply { sha256: sha.to_string(), mesh });
        }
    }
    let io = |e: std::io::Error| format!("read {path}: {e}");
    let mut file = fs::File::open(&file_path).map_err(io)?;
    let before = file.metadata().map_err(io)?;
    if !before.is_file() {
        return Err(format!("not a file: {path}"));
    }
    if before.len() > c.limits.max_file as u64 {
        // Not hashed either, so not kept.
        return Ok(Reply { sha256: String::new(), mesh: too_large(detail, &c.limits) });
    }
    let mut bytes = Vec::with_capacity(before.len() as usize);
    Read::by_ref(&mut file).take(c.limits.max_file as u64 + 1).read_to_end(&mut bytes).map_err(io)?;
    drop(file);
    // A save that landed while reading makes the bytes a mix of two files.
    let after = fs::metadata(&file_path).map_err(io)?;
    let same_time = match (before.modified(), after.modified()) {
        (Ok(a), Ok(b)) => a == b,
        _ => true,
    };
    if before.len() != after.len() || bytes.len() as u64 != before.len() || !same_time {
        return Err(format!("changed while reading: {path}"));
    }
    let sha = hex(&Sha256::digest(&bytes));
    // Asked with a stale (or no) sha, but this content is already known.
    if wanted != Some(sha.as_str()) {
        if let Some(mesh) = load_entry(c.cache, &sha, detail) {
            return Ok(Reply { sha256: sha, mesh });
        }
    }
    let mesh = make_mesh(bytes, detail, &c.limits);
    // A full disk or a locked cache costs the caching, not the mesh.
    let added = store_entry(c.cache, &sha, detail, &mesh).unwrap_or(0);
    account(c.cache, added, c.max_cache);
    Ok(Reply { sha256: sha, mesh })
}

// -------------------------------------------------------------------- commands

fn gate() -> &'static tokio::sync::Semaphore {
    static GATE: OnceLock<tokio::sync::Semaphore> = OnceLock::new();
    GATE.get_or_init(|| tokio::sync::Semaphore::new(MAX_PARALLEL))
}

/// Bump when the decoder, the decimation, the colours, the first view or the
/// buffer change: cached buffers have all of them baked in.
const CACHE_VERSION: &str = "v3";

fn cache_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let base = app.path().app_cache_dir().map_err(|e| format!("app_cache_dir: {e}"))?.join("part-meshes");
    static PRUNED: OnceLock<()> = OnceLock::new();
    // Off the async worker: an old version folder can be a gigabyte.
    PRUNED.get_or_init(|| {
        let old = base.clone();
        std::thread::spawn(move || prune_old_versions(&old, CACHE_VERSION));
    });
    Ok(base.join(CACHE_VERSION))
}

/// Best effort: remove the folders of older cache versions (`v` and digits)
/// inside `base`, and nothing else.
fn prune_old_versions(base: &Path, keep: &str) {
    let Ok(entries) = fs::read_dir(base) else { return };
    for e in entries.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        let old = name != keep && name.len() > 1 && name.starts_with('v') && name[1..].bytes().all(|b| b.is_ascii_digit());
        if old && e.file_type().is_ok_and(|t| t.is_dir()) {
            let _ = fs::remove_dir_all(e.path());
        }
    }
}

/// Mesh of a file in the vault working copy. `root` is the vault folder the
/// file must be inside. `Err` means nothing is known (missing, locked, outside
/// the folder, being saved).
#[tauri::command]
pub async fn part_mesh(
    app: tauri::AppHandle,
    root: String,
    path: String,
    sha256: Option<String>,
    detail: Option<String>,
) -> Result<Response, String> {
    let wanted = normalize_sha(sha256)?;
    let detail = parse_detail(detail.as_deref())?;
    let cache = cache_dir(&app)?;
    let _permit = gate().acquire().await.map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let c = Config { cache: &cache, max_cache: CACHE_MAX_BYTES, limits: Limits::default() };
        mesh_for_file(&c, &root, &path, wanted.as_deref(), detail).map(|r| Response::new(r.into_bytes()))
    })
    .await
    .map_err(|e| format!("mesh task panicked: {e}"))?
}

/// The mesh for content this machine has decoded before, by sha256 alone: an
/// older version, or a file that is no longer downloaded. Touches only the
/// cache. Empty when it was never seen here.
#[tauri::command]
pub async fn cached_part_mesh(
    app: tauri::AppHandle,
    sha256: String,
    detail: Option<String>,
) -> Result<Response, String> {
    let sha = normalize_sha(Some(sha256))?.unwrap_or_default();
    let detail = parse_detail(detail.as_deref())?;
    let cache = cache_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let found = load_entry(&cache, &sha, detail).map(|mesh| Reply { sha256: sha, mesh }.into_bytes());
        Response::new(found.unwrap_or_default())
    })
    .await
    .map_err(|e| format!("mesh task panicked: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use sw_mesh::synth::{self, cuboid, SynthPart};

    #[test]
    fn older_cache_versions_are_removed_and_nothing_else() {
        let base = std::env::temp_dir().join(format!("helios_mesh_prune_{}", uuid::Uuid::new_v4()));
        for d in ["v1/x", "v2", "v3", "vault", "v2b", "keep"] {
            fs::create_dir_all(base.join(d)).unwrap();
        }
        fs::write(base.join("v9"), b"a file, not a cache").unwrap();
        prune_old_versions(&base, "v3");
        let mut left: Vec<String> = fs::read_dir(&base).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
        left.sort();
        assert_eq!(left, ["keep", "v2b", "v3", "v9", "vault"]);
        prune_old_versions(&base.join("missing"), "v3");
        let _ = fs::remove_dir_all(&base);
    }

    /// A private folder pair: the vault working copy and the cache.
    struct Dirs {
        base: PathBuf,
    }
    impl Dirs {
        fn new() -> Self {
            let base = std::env::temp_dir().join(format!("helios_mesh_{}", uuid::Uuid::new_v4()));
            fs::create_dir_all(base.join("vault/SDM27")).unwrap();
            fs::create_dir_all(base.join("outside")).unwrap();
            Dirs { base }
        }
        fn root(&self) -> String {
            self.base.join("vault").to_string_lossy().into_owned()
        }
        fn cache(&self) -> PathBuf {
            self.base.join("cache")
        }
        fn put(&self, rel: &str, bytes: &[u8]) -> String {
            let p = self.base.join(rel);
            fs::write(&p, bytes).unwrap();
            p.to_string_lossy().into_owned()
        }
        fn ask(&self, path: &str, sha: Option<&str>) -> Result<Reply, String> {
            let cache = self.cache();
            let c = Config { cache: &cache, max_cache: CACHE_MAX_BYTES, limits: Limits::default() };
            mesh_for_file(&c, &self.root(), path, sha, Detail::Fast)
        }
        fn entries(&self) -> usize {
            fs::read_dir(self.cache())
                .into_iter()
                .flatten()
                .flatten()
                .flat_map(|d| fs::read_dir(d.path()).into_iter().flatten().flatten())
                .count()
        }
    }
    impl Drop for Dirs {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.base);
        }
    }

    fn part(size: f32) -> Vec<u8> {
        SynthPart::solid(cuboid([0.0; 3], [size, 0.02, 0.01])).file()
    }
    fn sha_of(b: &[u8]) -> String {
        hex(&Sha256::digest(b))
    }
    fn header(mesh: &[u8]) -> serde_json::Value {
        let n = u32::from_le_bytes(mesh[8..12].try_into().unwrap()) as usize;
        serde_json::from_slice(&mesh[16..16 + n]).unwrap()
    }

    #[test]
    fn gives_a_mesh_and_keeps_it() {
        let d = Dirs::new();
        let bytes = part(0.05);
        let p = d.put("vault/SDM27/a.SLDPRT", &bytes);
        let r = d.ask(&p, Some(&sha_of(&bytes))).unwrap();
        assert_eq!(r.sha256, sha_of(&bytes));
        assert_eq!((header(&r.mesh)["status"].as_str(), header(&r.mesh)["triangles"].as_u64()), (Some("ok"), Some(12)));
        assert_eq!(d.entries(), 1);
        // Same question with the content swapped out underneath: only the
        // cache can give the same answer.
        fs::write(&p, b"gone").unwrap();
        assert_eq!(d.ask(&p, Some(&sha_of(&bytes))).unwrap(), r);
        let wire = r.into_bytes();
        assert_eq!((&wire[..64], &wire[64..68]), (sha_of(&bytes).as_bytes(), &b"HM3D"[..]));
    }

    #[test]
    fn a_stale_sha_never_files_the_mesh_under_the_wrong_name() {
        let d = Dirs::new();
        let (old, new) = (part(0.05), part(0.09));
        let p = d.put("vault/SDM27/a.sldprt", &new);
        let r = d.ask(&p, Some(&sha_of(&old))).unwrap();
        assert_eq!(r.sha256, sha_of(&new));
        assert!(load_entry(&d.cache(), &sha_of(&old), Detail::Fast).is_none());
        assert!(load_entry(&d.cache(), &sha_of(&new), Detail::Fast).is_some());
        assert!(load_entry(&d.cache(), &sha_of(&new), Detail::Fine).is_none());
    }

    #[test]
    fn a_file_with_nothing_to_show_says_so_and_is_remembered() {
        let d = Dirs::new();
        for (name, bytes, status) in [
            ("none.sldprt", synth::file(&[("PreviewPNG", b"not a png".to_vec())]), "nostream"),
            ("empty.sldprt", SynthPart::default().file(), "empty"),
            ("zeros.sldasm", vec![0; 5000], "notsolidworks"),
        ] {
            let p = d.put(&format!("vault/SDM27/{name}"), &bytes);
            let r = d.ask(&p, None).unwrap();
            assert_eq!(header(&r.mesh)["status"].as_str(), Some(status));
            assert!(load_entry(&d.cache(), &sha_of(&bytes), Detail::Fast).is_some());
        }
    }

    #[test]
    fn a_file_over_the_limit_is_not_read() {
        let d = Dirs::new();
        let p = d.put("vault/SDM27/big.sldasm", &part(0.05));
        let cache = d.cache();
        let c = Config { cache: &cache, max_cache: 1 << 20, limits: Limits { max_file: 100, ..Limits::default() } };
        let r = mesh_for_file(&c, &d.root(), &p, None, Detail::Fast).unwrap();
        assert_eq!((header(&r.mesh)["status"].as_str(), d.entries()), (Some("toolarge"), 0));
        assert_eq!(&r.into_bytes()[..64], &[b'0'; 64]);
    }

    #[test]
    fn an_assembly_goes_the_same_way() {
        let d = Dirs::new();
        let p = d.put("vault/SDM27/a.SLDASM", &synth::assembly().file());
        let h = header(&d.ask(&p, None).unwrap().mesh);
        assert_eq!((h["kind"].as_str(), h["parts"].as_u64(), h["missing"].as_u64()), (Some("assembly"), Some(3), Some(1)));
    }

    #[test]
    fn refuses_paths_outside_the_vault_folder() {
        let d = Dirs::new();
        let bytes = part(0.05);
        let inside = d.put("vault/SDM27/a.sldprt", &bytes);
        let outside = d.put("outside/a.sldprt", &bytes);
        fs::create_dir_all(d.base.join("vault-old")).unwrap();
        let sibling = d.put("vault-old/a.sldprt", &bytes);
        let dotted = format!("{}/SDM27/../../outside/a.sldprt", d.root());
        for bad in [&outside, &sibling, &dotted] {
            let e = d.ask(bad, None).unwrap_err();
            assert!(e.contains("outside the vault folder"), "{e}");
        }
        // Even when the answer is cached.
        d.ask(&inside, None).unwrap();
        assert!(d.ask(&outside, Some(&sha_of(&bytes))).is_err());
        let cache = d.cache();
        let c = Config { cache: &cache, max_cache: CACHE_MAX_BYTES, limits: Limits::default() };
        let e = mesh_for_file(&c, "/", &inside, None, Detail::Fast);
        #[cfg(unix)]
        assert!(e.unwrap_err().contains("whole drive"));
        #[cfg(not(unix))]
        let _ = e;
    }

    #[test]
    fn refuses_folders_other_types_and_missing_files() {
        let d = Dirs::new();
        fs::create_dir_all(d.base.join("vault/SDM27/Front_TB.SLDPRT")).unwrap();
        let dir = d.base.join("vault/SDM27/Front_TB.SLDPRT").to_string_lossy().into_owned();
        assert!(d.ask(&dir, None).unwrap_err().contains("not a file"));
        for name in ["notes.txt", "sheet.slddrw"] {
            let p = d.put(&format!("vault/SDM27/{name}"), b"x");
            assert!(d.ask(&p, None).unwrap_err().contains("not a SolidWorks part"));
        }
        assert!(d.ask(&format!("{}/nope.sldprt", d.root()), None).is_err());
        assert_eq!(d.entries(), 0);
    }

    #[cfg(unix)]
    #[test]
    fn refuses_symlinks_out_of_the_vault() {
        let d = Dirs::new();
        let target = d.put("outside/a.sldprt", &part(0.05));
        let link = d.base.join("vault/SDM27/link.sldprt");
        std::os::unix::fs::symlink(&target, &link).unwrap();
        assert!(d.ask(&link.to_string_lossy(), None).unwrap_err().contains("symlink"));
        std::os::unix::fs::symlink(d.base.join("outside"), d.base.join("vault/SDM27/dir")).unwrap();
        let through = d.base.join("vault/SDM27/dir/a.sldprt");
        assert!(d.ask(&through.to_string_lossy(), None).unwrap_err().contains("outside the vault folder"));
    }

    #[test]
    fn a_damaged_cache_file_is_remade() {
        let d = Dirs::new();
        let bytes = part(0.05);
        let p = d.put("vault/SDM27/a.sldprt", &bytes);
        let sha = sha_of(&bytes);
        let good = d.ask(&p, Some(&sha)).unwrap();
        let path = entry_path(&d.cache(), &sha, Detail::Fast);
        let whole = fs::read(&path).unwrap();
        for broken in [&whole[..whole.len() - 20], &whole[8..], b"HM3D", b""] {
            fs::write(&path, broken).unwrap();
            assert!(load_entry(&d.cache(), &sha, Detail::Fast).is_none());
            assert_eq!(d.ask(&p, Some(&sha)).unwrap(), good);
        }
    }

    #[test]
    fn the_cache_drops_the_least_recently_used() {
        let d = Dirs::new();
        let cache = d.cache();
        let mesh = too_large(Detail::Fast, &Limits::default());
        let each = mesh.len() as u64 + 8;
        let shas: Vec<String> = (0..10u8).map(|i| sha_of(&[i])).collect();
        for (i, s) in shas.iter().enumerate() {
            store_entry(&cache, s, Detail::Fast, &mesh).unwrap();
            let f = fs::OpenOptions::new().append(true).open(entry_path(&cache, s, Detail::Fast)).unwrap();
            f.set_modified(SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(1000 + i as u64)).unwrap();
        }
        assert_eq!(evict(&cache, each * 20), each * 10, "under the limit nothing goes");
        assert!(evict(&cache, each * 6) <= each * 6 / 5 * 4);
        assert!(!entry_path(&cache, &shas[0], Detail::Fast).exists());
        assert!(entry_path(&cache, &shas[9], Detail::Fast).exists());
        assert_eq!(evict(&d.base.join("never"), 10), 0);
    }

    #[test]
    fn only_a_sha_can_name_a_cache_file() {
        assert!(normalize_sha(Some("../../etc/passwd".into())).is_err());
        assert!(normalize_sha(Some("a".repeat(63))).is_err());
        assert_eq!(normalize_sha(Some("AB".repeat(32))).unwrap(), Some("ab".repeat(32)));
        assert_eq!(normalize_sha(None).unwrap(), None);
        assert!(parse_detail(Some("huge")).is_err());
    }
}
