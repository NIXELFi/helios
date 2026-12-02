//! The picture SolidWorks saved inside a part, assembly or drawing in the
//! vault working copy.
//!
//! Read only: the file is opened for reading, the preview is cut out of it
//! (`pdm_sw_parser::preview`), trimmed (`preview_image`) and kept in the app
//! cache under the file's sha256. Nothing is uploaded or written next to the
//! file.
//!
//! Two sizes are kept: `full` (as saved, at most 640x480 in practice) and
//! `thumb` (192 px on the long edge, for list rows). A file that was read and
//! has no picture is remembered too, so it is not read again.
//!
//! The cache key is the sha256 computed HERE from the bytes the picture came
//! from, never the one the caller asked with: the working copy can change
//! between the folder scan and this call, and a picture filed under the wrong
//! sha would be wrong for good. When the two differ the reply says so
//! (`sha256` is what is on disk) and the caller decides.

use std::fs;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Component, Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::SystemTime;

use base64::Engine;
use pdm_sw_parser::preview_image::{downscale, encode_png, trim_preview, PreviewKind};
use serde::Serialize;
use tauri::Manager;

use super::sha256::Sha256;

/// Longest edge of the small copy: 96 px captions on a 2x display.
const THUMB_EDGE: u32 = 192;
/// Cache ceiling. At about 35 KB a file this is roughly 7,000 parts.
const CACHE_MAX_BYTES: u64 = 256 * 1024 * 1024;
/// Larger than any preview this module writes.
const ENTRY_MAX_BYTES: u64 = 8 * 1024 * 1024;
/// Above this the file is not hashed, so its picture is not kept.
const HASH_MAX_BYTES: u64 = 1024 * 1024 * 1024;
/// Pictures read at once. A fast scroll must not own the disk while
/// SOLIDWORKS is opening something.
const MAX_PARALLEL: usize = 3;

const SW_EXTENSIONS: [&str; 3] = ["sldprt", "sldasm", "slddrw"];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Size {
    Thumb,
    Full,
}

impl Size {
    fn parse(s: Option<&str>) -> Result<Self, String> {
        match s {
            Some("thumb") => Ok(Size::Thumb),
            None | Some("full") => Ok(Size::Full),
            Some(other) => Err(format!("unknown preview size: {other}")),
        }
    }
    fn suffix(self) -> &'static str {
        match self {
            Size::Thumb => "t",
            Size::Full => "f",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    /// `data:image/png;base64,...`
    pub url: String,
    pub width: u32,
    pub height: u32,
    /// cutout | sheet | plain
    pub kind: &'static str,
    /// 0 (black) to 255. Dark parts need a lighter backing in the dark theme.
    pub luma: u8,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewReply {
    /// ready | none. `none` means the file was read and has no picture.
    pub status: &'static str,
    pub preview: Option<Preview>,
    /// sha256 of the bytes the answer is about. Null only for a file too large
    /// to hash.
    pub sha256: Option<String>,
}

/// One cached picture (or the fact that there is none).
#[derive(Debug, Clone, PartialEq)]
enum Entry {
    None,
    Picture { kind: PreviewKind, luma: u8, png: Vec<u8> },
}

impl Entry {
    fn into_reply(self, sha256: Option<String>) -> PreviewReply {
        match self {
            Entry::None => PreviewReply { status: "none", preview: None, sha256 },
            Entry::Picture { kind, luma, png } => {
                let be = |o: usize| u32::from_be_bytes([png[o], png[o + 1], png[o + 2], png[o + 3]]);
                let (width, height) = (be(16), be(20));
                let mut url = String::from("data:image/png;base64,");
                base64::engine::general_purpose::STANDARD.encode_string(&png, &mut url);
                PreviewReply {
                    status: "ready",
                    preview: Some(Preview { url, width, height, kind: kind.as_str(), luma }),
                    sha256,
                }
            }
        }
    }

    // On disk: "HPV1", kind byte (255 = no picture), luma byte, then the PNG.
    fn to_bytes(&self) -> Vec<u8> {
        let mut out = b"HPV1".to_vec();
        match self {
            Entry::None => out.extend([255, 0]),
            Entry::Picture { kind, luma, png } => {
                out.extend([kind.to_byte(), *luma]);
                out.extend_from_slice(png);
            }
        }
        out
    }

    fn from_bytes(b: &[u8]) -> Option<Self> {
        if b.len() < 6 || &b[..4] != b"HPV1" {
            return None;
        }
        if b[4] == 255 {
            return (b.len() == 6).then_some(Entry::None);
        }
        let png = &b[6..];
        // Signature, IHDR, and the IEND trailer, so a half written file is a miss.
        let whole = png.len() > 57
            && png.starts_with(&[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a])
            && &png[12..16] == b"IHDR"
            && &png[png.len() - 8..png.len() - 4] == b"IEND";
        if !whole {
            return None;
        }
        Some(Entry::Picture { kind: PreviewKind::from_byte(b[4])?, luma: b[5], png: png.to_vec() })
    }
}

// ---------------------------------------------------------------- path safety

/// Resolve `path` to a real file inside `root`, or say why not.
///
/// Same rules as `set_path_readonly` (no symlink leaf, work on the canonical
/// target) plus: it must land inside the vault folder, be a regular file and
/// carry a SolidWorks extension.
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
    if !SW_EXTENSIONS.contains(&ext.as_str()) {
        return Err(format!("not a SolidWorks file: {path}"));
    }
    Ok(file)
}

fn is_sha256(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit())
}

// ---------------------------------------------------------------------- cache

fn entry_path(cache: &Path, sha: &str, size: Size) -> PathBuf {
    cache.join(&sha[..2]).join(format!("{sha}.{}", size.suffix()))
}

fn load_entry(cache: &Path, sha: &str, size: Size) -> Option<Entry> {
    let path = entry_path(cache, sha, size);
    let mut file = fs::File::open(&path).ok()?;
    if file.metadata().ok()?.len() > ENTRY_MAX_BYTES {
        return None;
    }
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes).ok()?;
    let entry = Entry::from_bytes(&bytes)?;
    // Last use, for eviction. Best effort.
    if let Ok(f) = fs::OpenOptions::new().append(true).open(&path) {
        let _ = f.set_modified(SystemTime::now());
    }
    Some(entry)
}

/// Write then rename, so a reader never sees half a file.
fn store_entry(cache: &Path, sha: &str, size: Size, entry: &Entry) -> std::io::Result<u64> {
    let path = entry_path(cache, sha, size);
    let dir = path.parent().unwrap_or(cache);
    fs::create_dir_all(dir)?;
    let bytes = entry.to_bytes();
    let temp = dir.join(format!("{}.tmp", uuid::Uuid::new_v4()));
    let done = fs::write(&temp, &bytes).and_then(|()| fs::rename(&temp, &path));
    if done.is_err() {
        let _ = fs::remove_file(&temp);
    }
    done.map(|()| bytes.len() as u64)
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

// ------------------------------------------------------------------ extraction

/// sha256 of the whole file from this handle, or `None` when it is too large.
fn hash_handle(file: &mut fs::File, len: u64) -> std::io::Result<Option<String>> {
    if len > HASH_MAX_BYTES {
        return Ok(None);
    }
    file.seek(SeekFrom::Start(0))?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 1024 * 1024];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(Some(hasher.finalize().iter().map(|b| format!("{b:02x}")).collect()))
}

/// (full, thumb) for an open file.
fn make_entries(file: &mut fs::File, is_drawing: bool) -> std::io::Result<(Entry, Entry)> {
    let Some(png) = pdm_sw_parser::extract_preview_png(&mut *file)? else {
        return Ok((Entry::None, Entry::None));
    };
    Ok(entries_of(&png, is_drawing))
}

fn entries_of(png: &[u8], is_drawing: bool) -> (Entry, Entry) {
    let Some(pic) = trim_preview(png, is_drawing) else {
        return (Entry::None, Entry::None);
    };
    let small = downscale(&pic, THUMB_EDGE);
    let entry = |p: &pdm_sw_parser::preview_image::Picture| match encode_png(p.width, p.height, &p.rgba) {
        Some(png) => Entry::Picture { kind: p.kind, luma: p.luma, png },
        None => Entry::None,
    };
    (entry(&pic), entry(&small))
}

fn preview_for_file(
    cache: &Path,
    max_cache: u64,
    root: &str,
    path: &str,
    wanted: Option<&str>,
    size: Size,
) -> Result<PreviewReply, String> {
    let file_path = resolve_in_root(root, path)?;
    if let Some(sha) = wanted {
        if let Some(hit) = load_entry(cache, sha, size) {
            return Ok(hit.into_reply(Some(sha.to_string())));
        }
    }
    let io = |e: std::io::Error| format!("read {path}: {e}");
    let mut file = fs::File::open(&file_path).map_err(io)?;
    let before = file.metadata().map_err(io)?;
    if !before.is_file() {
        return Err(format!("not a file: {path}"));
    }
    let is_drawing = file_path
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("slddrw"));
    let sha = hash_handle(&mut file, before.len()).map_err(io)?;
    if let Some(s) = sha.as_deref() {
        // Asked with a stale (or no) sha, but this content is already known.
        if wanted != Some(s) {
            if let Some(hit) = load_entry(cache, s, size) {
                return Ok(hit.into_reply(sha));
            }
        }
    }
    let (full, thumb) = make_entries(&mut file, is_drawing).map_err(io)?;
    // Hash and picture must describe the same bytes: a save that landed in
    // between (in place or by replacing the file) makes both worthless.
    let after = fs::metadata(&file_path).map_err(io)?;
    let same_time = match (before.modified(), after.modified()) {
        (Ok(a), Ok(b)) => a == b,
        _ => true,
    };
    if before.len() != after.len() || !same_time {
        return Err(format!("changed while reading: {path}"));
    }
    if let Some(s) = sha.as_deref() {
        // A full disk or a locked cache costs the caching, not the picture.
        let mut added = 0;
        for (sz, e) in [(Size::Full, &full), (Size::Thumb, &thumb)] {
            added += store_entry(cache, s, sz, e).unwrap_or(0);
        }
        account(cache, added, max_cache);
    }
    let entry = match size {
        Size::Full => full,
        Size::Thumb => thumb,
    };
    Ok(entry.into_reply(sha))
}

// -------------------------------------------------------------------- commands

fn gate() -> &'static tokio::sync::Semaphore {
    static GATE: OnceLock<tokio::sync::Semaphore> = OnceLock::new();
    GATE.get_or_init(|| tokio::sync::Semaphore::new(MAX_PARALLEL))
}

fn cache_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    // v1: bump when trimming changes, so old pictures are remade.
    app.path()
        .app_cache_dir()
        .map(|d| d.join("part-previews").join("v1"))
        .map_err(|e| format!("app_cache_dir: {e}"))
}

fn normalize_sha(sha256: Option<String>) -> Result<Option<String>, String> {
    match sha256 {
        None => Ok(None),
        Some(s) if is_sha256(&s) => Ok(Some(s.to_ascii_lowercase())),
        Some(_) => Err("not a sha256".into()),
    }
}

/// Preview of a file in the vault working copy. `root` is the vault folder the
/// file must be inside. `Err` means nothing is known (missing, locked, outside
/// the folder); `status: "none"` means it was read and has no picture.
#[tauri::command]
pub async fn part_preview(
    app: tauri::AppHandle,
    root: String,
    path: String,
    sha256: Option<String>,
    size: Option<String>,
) -> Result<PreviewReply, String> {
    let wanted = normalize_sha(sha256)?;
    let size = Size::parse(size.as_deref())?;
    let cache = cache_dir(&app)?;
    let _permit = gate().acquire().await.map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        preview_for_file(&cache, CACHE_MAX_BYTES, &root, &path, wanted.as_deref(), size)
    })
    .await
    .map_err(|e| format!("preview task panicked: {e}"))?
}

/// The picture for content this machine has seen before, by sha256 alone: an
/// older version, or a file that is no longer downloaded. Touches only the
/// cache. Null when it was never seen here.
#[tauri::command]
pub async fn cached_part_preview(
    app: tauri::AppHandle,
    sha256: String,
    size: Option<String>,
) -> Result<Option<PreviewReply>, String> {
    let sha = normalize_sha(Some(sha256))?.unwrap_or_default();
    let size = Size::parse(size.as_deref())?;
    let cache = cache_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        load_entry(&cache, &sha, size).map(|e| e.into_reply(Some(sha)))
    })
    .await
    .map_err(|e| format!("preview task panicked: {e}"))
}

/// Trim a picture the server cut out of a stored version, and keep it under that
/// version's sha so it is fetched once per computer. `png` is null when the
/// server looked and there is none.
#[tauri::command]
pub async fn keep_part_preview(
    app: tauri::AppHandle,
    sha256: String,
    png: Option<String>,
    drawing: bool,
    size: Option<String>,
) -> Result<PreviewReply, String> {
    let sha = normalize_sha(Some(sha256))?.unwrap_or_default();
    let size = Size::parse(size.as_deref())?;
    let cache = cache_dir(&app)?;
    let _permit = gate().acquire().await.map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || keep(&cache, CACHE_MAX_BYTES, sha, png.as_deref(), drawing, size))
        .await
        .map_err(|e| format!("preview task panicked: {e}"))?
}

fn keep(cache: &Path, max: u64, sha: String, png: Option<&str>, drawing: bool, size: Size) -> Result<PreviewReply, String> {
    let (full, thumb) = match png {
        None => (Entry::None, Entry::None),
        Some(b64) => {
            if b64.len() as u64 > ENTRY_MAX_BYTES / 3 * 4 {
                return Err("picture too large".into());
            }
            let bytes = base64::engine::general_purpose::STANDARD.decode(b64).map_err(|e| format!("not base64: {e}"))?;
            let edge = |o: usize| u32::from_be_bytes([bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]]);
            let sane = bytes.len() > 57
                && bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a])
                && &bytes[12..16] == b"IHDR"
                && (1..=2048).contains(&edge(16))
                && (1..=2048).contains(&edge(20));
            if !sane {
                return Err("not a usable picture".into());
            }
            entries_of(&bytes, drawing)
        }
    };
    let mut added = 0;
    for (sz, e) in [(Size::Full, &full), (Size::Thumb, &thumb)] {
        added += store_entry(cache, &sha, sz, e).unwrap_or(0);
    }
    account(cache, added, max);
    Ok(match size { Size::Full => full, Size::Thumb => thumb }.into_reply(Some(sha)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn a_picture_from_the_server_is_kept_and_a_bad_one_is_not() {
        let d = Dirs::new();
        let sha = "ab".repeat(32);
        let rgba: Vec<u8> = (0..40 * 30).flat_map(|i| if i % 40 > 10 && i % 40 < 30 { [90, 90, 90, 255] } else { [255, 255, 255, 255] }).collect();
        let png = base64::engine::general_purpose::STANDARD.encode(encode_png(40, 30, &rgba).unwrap());
        let r = keep(&d.cache(), CACHE_MAX_BYTES, sha.clone(), Some(&png), false, Size::Full).unwrap();
        assert_eq!(r.status, "ready");
        assert!(load_entry(&d.cache(), &sha, Size::Thumb).is_some());
        assert!(keep(&d.cache(), CACHE_MAX_BYTES, sha.clone(), Some("AAAA"), false, Size::Full).is_err());
        assert!(keep(&d.cache(), CACHE_MAX_BYTES, sha.clone(), Some("!!"), false, Size::Full).is_err());
        let none = "cd".repeat(32);
        assert_eq!(keep(&d.cache(), CACHE_MAX_BYTES, none.clone(), None, false, Size::Full).unwrap().status, "none");
        assert_eq!(load_entry(&d.cache(), &none, Size::Full), Some(Entry::None));
    }

    /// A private folder pair: the vault working copy and the cache.
    struct Dirs {
        base: PathBuf,
    }
    impl Dirs {
        fn new() -> Self {
            let base = std::env::temp_dir().join(format!("helios_preview_{}", uuid::Uuid::new_v4()));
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
        fn ask(&self, path: &str, sha: Option<&str>, size: Size) -> Result<PreviewReply, String> {
            preview_for_file(&self.cache(), CACHE_MAX_BYTES, &self.root(), path, sha, size)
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

    fn part(shade: u8) -> Vec<u8> {
        let (w, h) = (640u32, 480u32);
        let mut px = Vec::new();
        for y in 0..h {
            for x in 0..w {
                let on = (100..500).contains(&x) && (80..400).contains(&y);
                px.extend(if on { [shade, shade, shade, 255] } else { [255; 4] });
            }
        }
        sw_file(Some(&encode_png(w, h, &px).unwrap()))
    }

    fn sw_file(png: Option<&[u8]>) -> Vec<u8> {
        let mut f = vec![1, 2, 3, 4, 0, 0, 0, 4];
        f.extend(vec![0xa5; 500]);
        if let Some(png) = png {
            let mut e = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::fast());
            e.write_all(png).unwrap();
            let packed = e.finish().unwrap();
            let mut crc = flate2::Crc::new();
            crc.update(png);
            f.extend([0x14, 0, 6, 0, 8, 0, 0, 0, 0, 0]);
            f.extend(crc.sum().to_le_bytes());
            f.extend((packed.len() as u32).to_le_bytes());
            f.extend((png.len() as u32).to_le_bytes());
            f.extend(10u32.to_le_bytes());
            f.extend(b"PreviewPNG".iter().map(|b| b.rotate_right(4)));
            f.extend(packed);
        }
        f.extend([0x5a; 300]);
        f
    }

    fn sha_of(bytes: &[u8]) -> String {
        Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
    }

    #[test]
    fn gives_a_trimmed_picture_and_keeps_both_sizes() {
        let d = Dirs::new();
        let bytes = part(120);
        let p = d.put("vault/SDM27/a.SLDPRT", &bytes);
        let r = d.ask(&p, Some(&sha_of(&bytes)), Size::Full).unwrap();
        assert_eq!(r.status, "ready");
        assert_eq!(r.sha256.as_deref(), Some(sha_of(&bytes).as_str()));
        let pic = r.preview.unwrap();
        assert_eq!((pic.width, pic.height, pic.kind), (404, 324, "cutout"));
        assert!(pic.url.starts_with("data:image/png;base64,iVBOR"));
        assert_eq!(d.entries(), 2);
        let t = d.ask(&p, Some(&sha_of(&bytes)), Size::Thumb).unwrap().preview.unwrap();
        assert_eq!(t.width, THUMB_EDGE);
    }

    #[test]
    fn a_known_sha_is_served_from_the_cache() {
        let d = Dirs::new();
        let bytes = part(120);
        let p = d.put("vault/SDM27/a.sldprt", &bytes);
        let sha = sha_of(&bytes);
        let first = d.ask(&p, Some(&sha), Size::Full).unwrap();
        // Same question with the content swapped out underneath: only the
        // cache can give the same answer.
        fs::write(&p, b"gone").unwrap();
        assert_eq!(d.ask(&p, Some(&sha), Size::Full).unwrap(), first);
        assert_eq!(load_entry(&d.cache(), &sha, Size::Full).unwrap().into_reply(Some(sha)), first);
    }

    #[test]
    fn a_stale_sha_never_files_the_picture_under_the_wrong_name() {
        let d = Dirs::new();
        let (old, new) = (part(120), part(60));
        let p = d.put("vault/SDM27/a.sldprt", &new);
        let r = d.ask(&p, Some(&sha_of(&old)), Size::Full).unwrap();
        assert_eq!(r.sha256, Some(sha_of(&new)));
        assert!(load_entry(&d.cache(), &sha_of(&old), Size::Full).is_none());
        assert!(load_entry(&d.cache(), &sha_of(&new), Size::Full).is_some());
    }

    #[test]
    fn a_file_without_a_picture_is_remembered() {
        let d = Dirs::new();
        let bytes = sw_file(None);
        let p = d.put("vault/SDM27/Mirror.sldprt", &bytes);
        let r = d.ask(&p, None, Size::Thumb).unwrap();
        assert_eq!((r.status, r.preview.is_none()), ("none", true));
        assert_eq!(load_entry(&d.cache(), &sha_of(&bytes), Size::Full), Some(Entry::None));
    }

    #[test]
    fn refuses_paths_outside_the_vault_folder() {
        let d = Dirs::new();
        let bytes = part(120);
        let inside = d.put("vault/SDM27/a.sldprt", &bytes);
        let outside = d.put("outside/a.sldprt", &bytes);
        let sibling = {
            fs::create_dir_all(d.base.join("vault-old")).unwrap();
            d.put("vault-old/a.sldprt", &bytes)
        };
        let dotted = format!("{}/SDM27/../../outside/a.sldprt", d.root());
        for bad in [&outside, &sibling, &dotted] {
            let e = d.ask(bad, None, Size::Full).unwrap_err();
            assert!(e.contains("outside the vault folder"), "{e}");
        }
        // Even when the answer is cached.
        d.ask(&inside, None, Size::Full).unwrap();
        assert!(d.ask(&outside, Some(&sha_of(&bytes)), Size::Full).is_err());
        let e = preview_for_file(&d.cache(), CACHE_MAX_BYTES, "/", &inside, None, Size::Full);
        #[cfg(unix)]
        assert!(e.unwrap_err().contains("whole drive"));
        #[cfg(not(unix))]
        let _ = e;
    }

    #[test]
    fn refuses_folders_other_types_and_missing_files() {
        let d = Dirs::new();
        // Some team folders really are named like parts.
        fs::create_dir_all(d.base.join("vault/SDM27/Front_TB.SLDPRT")).unwrap();
        let dir = d.base.join("vault/SDM27/Front_TB.SLDPRT").to_string_lossy().into_owned();
        assert!(d.ask(&dir, None, Size::Full).unwrap_err().contains("not a file"));
        let txt = d.put("vault/SDM27/notes.txt", b"x");
        assert!(d.ask(&txt, None, Size::Full).unwrap_err().contains("not a SolidWorks file"));
        assert!(d.ask(&format!("{}/nope.sldprt", d.root()), None, Size::Full).is_err());
        assert_eq!(d.entries(), 0);
    }

    #[cfg(unix)]
    #[test]
    fn refuses_symlinks_out_of_the_vault() {
        let d = Dirs::new();
        let target = d.put("outside/a.sldprt", &part(120));
        let link = d.base.join("vault/SDM27/link.sldprt");
        std::os::unix::fs::symlink(&target, &link).unwrap();
        assert!(d.ask(&link.to_string_lossy(), None, Size::Full).unwrap_err().contains("symlink"));
        let dirlink = d.base.join("vault/SDM27/dir");
        std::os::unix::fs::symlink(d.base.join("outside"), &dirlink).unwrap();
        let through = dirlink.join("a.sldprt");
        assert!(d
            .ask(&through.to_string_lossy(), None, Size::Full)
            .unwrap_err()
            .contains("outside the vault folder"));
    }

    #[test]
    fn a_damaged_cache_file_is_remade() {
        let d = Dirs::new();
        let bytes = part(120);
        let p = d.put("vault/SDM27/a.sldprt", &bytes);
        let sha = sha_of(&bytes);
        let good = d.ask(&p, Some(&sha), Size::Full).unwrap();
        let path = entry_path(&d.cache(), &sha, Size::Full);
        let whole = fs::read(&path).unwrap();
        for broken in [&whole[..whole.len() - 20], b"HPV1", b"", b"HPV1\xff\x00junk"] {
            fs::write(&path, broken).unwrap();
            assert!(load_entry(&d.cache(), &sha, Size::Full).is_none());
            assert_eq!(d.ask(&p, Some(&sha), Size::Full).unwrap(), good);
        }
    }

    #[test]
    fn the_cache_drops_the_least_recently_used() {
        let d = Dirs::new();
        let cache = d.cache();
        let entry = Entry::Picture { kind: PreviewKind::Cutout, luma: 9, png: vec![7; 1000] };
        let shas: Vec<String> = (0..10u8).map(|i| sha_of(&[i])).collect();
        for (i, s) in shas.iter().enumerate() {
            store_entry(&cache, s, Size::Full, &entry).unwrap();
            let f = fs::OpenOptions::new().append(true).open(entry_path(&cache, s, Size::Full)).unwrap();
            f.set_modified(SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(1000 + i as u64)).unwrap();
        }
        assert_eq!(evict(&cache, 20_000), 10_060, "under the limit nothing goes");
        let left = evict(&cache, 6_000);
        assert!(left <= 4_800, "{left}");
        assert!(!entry_path(&cache, &shas[0], Size::Full).exists());
        assert!(entry_path(&cache, &shas[9], Size::Full).exists());
        assert_eq!(evict(&d.base.join("never"), 10), 0);
    }

    #[test]
    fn only_a_sha_can_name_a_cache_file() {
        assert!(normalize_sha(Some("../../etc/passwd".into())).is_err());
        assert!(normalize_sha(Some("a".repeat(63))).is_err());
        assert_eq!(normalize_sha(Some("AB".repeat(32))).unwrap(), Some("ab".repeat(32)));
        assert_eq!(normalize_sha(None).unwrap(), None);
        assert!(Size::parse(Some("huge")).is_err());
    }
}
