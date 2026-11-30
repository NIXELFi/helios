//! Which SOLIDWORKS a file was saved in, which ones this computer has, and whether
//! the `~$` markers in a folder can be believed.

use std::fs::File;
use std::io::{Read, Seek, SeekFrom};

/// The file's own list of streams ends it. Seen at most 4 KB before the end.
const TAIL: u64 = 64 * 1024;
const MARK: &[u8] = b"_MO_VERSION_";

/// `_MO_VERSION_19000/` in the list of streams of a file saved by 2015 or later
/// (names are stored with the halves of each byte swapped): 2026. None: an older
/// kind of file, not one of SOLIDWORKS's, or not readable.
fn year_in(tail: &[u8]) -> Option<u32> {
    let swap = |b: u8| b.rotate_left(4);
    let mark: Vec<u8> = MARK.iter().map(|b| swap(*b)).collect();
    let mut best = None;
    for (i, w) in tail.windows(mark.len()).enumerate() {
        if w != mark.as_slice() {
            continue;
        }
        let digits: String = tail[i + mark.len()..]
            .iter()
            .take(6)
            .map(|b| swap(*b) as char)
            .take_while(|c| c.is_ascii_digit())
            .collect();
        if let Ok(v) = digits.parse::<u32>() {
            // 8000 is 2015. Anything else is not a version this knows.
            if (8000..60_000).contains(&v) {
                best = best.max(Some(v / 1000 + 2007));
            }
        }
    }
    best
}

fn saved_in(path: &str) -> Option<u32> {
    let mut f = File::open(path).ok()?;
    let len = f.metadata().ok()?.len();
    f.seek(SeekFrom::Start(len.saturating_sub(TAIL))).ok()?;
    let mut tail = Vec::new();
    f.take(TAIL).read_to_end(&mut tail).ok()?;
    year_in(&tail)
}

/// One answer per path, in order. Reads the end of each file only.
#[tauri::command]
pub async fn sw_saved_in(paths: Vec<String>) -> Result<Vec<Option<u32>>, String> {
    tauri::async_runtime::spawn_blocking(move || paths.iter().map(|p| saved_in(p)).collect())
        .await
        .map_err(|e| format!("sw_saved_in: {e}"))
}

/// The SOLIDWORKS years installed here. Empty: none, or not Windows.
#[tauri::command]
pub async fn sw_years_here() -> Result<Vec<u32>, String> {
    tauri::async_runtime::spawn_blocking(years_here)
        .await
        .map_err(|e| format!("sw_years_here: {e}"))
}

#[cfg(windows)]
fn years_here() -> Vec<u32> {
    crate::addin_injector::sw_detect::solidworks_years()
}
#[cfg(not(windows))]
fn years_here() -> Vec<u32> {
    Vec::new()
}

/// SOLIDWORKS leaves `~$name` behind when it crashes. True only when it is certain
/// that no SOLIDWORKS holds them: the folder is on a disk of this computer (nobody
/// else's can have it), and none is running here.
#[tauri::command]
pub async fn sw_markers_stale(root: String) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || markers_stale(&root))
        .await
        .map_err(|e| format!("sw_markers_stale: {e}"))
}

#[cfg(windows)]
fn markers_stale(root: &str) -> bool {
    own_disk(root) && crate::addin_injector::sw_detect::sldworks_running() == Some(false)
}
#[cfg(not(windows))]
fn markers_stale(_root: &str) -> bool {
    false
}

#[cfg(windows)]
fn own_disk(root: &str) -> bool {
    #[link(name = "kernel32")]
    extern "system" {
        fn GetDriveTypeW(root: *const u16) -> u32;
    }
    const FIXED: u32 = 3;
    let b = root.as_bytes();
    if b.len() < 3 || !b[0].is_ascii_alphabetic() || b[1] != b':' || !matches!(b[2], b'\\' | b'/') {
        return false;
    }
    let drive: Vec<u16> = format!("{}:\\", b[0] as char).encode_utf16().chain([0]).collect();
    // SAFETY: a nul-terminated UTF-16 string that outlives the call.
    unsafe { GetDriveTypeW(drive.as_ptr()) == FIXED }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn swapped(s: &str) -> Vec<u8> {
        s.bytes().map(|b| b.rotate_left(4)).collect()
    }

    #[test]
    fn reads_the_year_from_the_end() {
        let mut b = vec![0u8; 200];
        b.extend(swapped("_MO_VERSION_18000/History"));
        b.extend([1, 2, 3]);
        assert_eq!(year_in(&b), Some(2025));
        b.extend(swapped("_MO_VERSION_19000/Biography"));
        assert_eq!(year_in(&b), Some(2026));
    }

    #[test]
    fn says_nothing_it_does_not_know() {
        assert_eq!(year_in(&[]), None);
        assert_eq!(year_in(&[0u8; 5000]), None);
        assert_eq!(year_in(b"_MO_VERSION_19000/ in plain text"), None);
        assert_eq!(year_in(&swapped("_MO_VERSION_")), None);
        assert_eq!(year_in(&swapped("_MO_VERSION_77/")), None);
    }

    #[test]
    fn a_short_file_is_read_and_a_missing_one_is_none() {
        let p = std::env::temp_dir().join(format!("helios-swver-{}.sldprt", std::process::id()));
        std::fs::write(&p, swapped("x_MO_VERSION_17000/")).unwrap();
        assert_eq!(saved_in(&p.to_string_lossy()), Some(2024));
        let _ = std::fs::remove_file(&p);
        assert_eq!(saved_in(&p.to_string_lossy()), None);
    }

    #[cfg(windows)]
    #[test]
    fn a_share_is_never_our_own_disk() {
        assert!(!own_disk(r"\\server\share\vault"));
        assert!(!own_disk("//server/share"));
        assert!(!own_disk("relative"));
        assert!(!own_disk(""));
        assert!(own_disk(&std::env::temp_dir().to_string_lossy()));
    }
}
