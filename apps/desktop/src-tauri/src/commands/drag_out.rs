//! Dragging files of the vaults out of Helios, into SOLIDWORKS or wherever else files are
//! taken: Windows's own drag, as Explorer does it.
//!
//! A page cannot hand a real file to another program. The window asks for files by their
//! place under the Helios folder; which folder that is it has told once (`bridge_set_ui`),
//! and nothing outside it is ever handed out. Copy and link are allowed, as from the pane in
//! SOLIDWORKS, and a move is not, so no target can ask for one: the vault's copy never leaves
//! its folder.
//!
//! Dropped back on Helios the files look like any from Explorer, which the Vault would add.
//! So they carry a mark of ours, in the form a page reads its own drags from. The pane's
//! drags carry it too (solidworks-addin/src/Ui/DragOut.cs), with no files named in it.
//!
//! The drag runs on the window's thread, and so does the program it is dropped on, for as long
//! as it works at the drop: the window stands still meanwhile. What the add-in has asked for
//! is waited for (`bridge::ops` says "not known", never "failed"), and the window holds the
//! updater (`vault:drag`).

use std::path::{Component, PathBuf};
use std::sync::Arc;

use serde::Serialize;
use tauri::State;

use crate::bridge::BridgeState;

/// What a file of the vault is dragged as inside Helios (next/vault).
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) const MARK: &str = "application/x-helios-vault-files";
const MAX_FILES: usize = 500;

/// Windows gives no item for a longer path.
const MAX_PATH: usize = 259;

pub(crate) fn enough(files: &[String]) -> Result<(), String> {
    match files.len() {
        0 => Err("there is no file to drag".into()),
        n if n > MAX_FILES => Err(format!("these are {n} files, and {MAX_FILES} can be dragged at a time")),
        _ => Ok(()),
    }
}

/// The file at this place under the root, or why it is none. Only text is taken apart
/// here; what it really is (a link, a junction) is looked at on disk.
pub(crate) fn resolve(root: &str, rel: &str) -> Result<PathBuf, String> {
    let name = rel.rsplit(['/', '\\']).next().unwrap_or_default();
    let no = || format!("{} is no file of the Helios folder", if name.is_empty() { "that" } else { name });
    if root.is_empty() || rel.is_empty() || rel.contains([':', '\0']) {
        return Err(no());
    }
    let mut path = PathBuf::from(root);
    for seg in rel.split(['/', '\\']) {
        if seg.is_empty() || seg == "." || seg == ".." {
            return Err(no());
        }
        path.push(seg);
    }
    let root = std::fs::canonicalize(root).map_err(|_| no())?;
    // "/" or a bare drive would make the check below meaningless.
    if !root.components().any(|c| matches!(c, Component::Normal(_))) {
        return Err("the Helios folder is a whole drive".into());
    }
    let long = path.to_string_lossy().encode_utf16().count();
    if long > MAX_PATH {
        return Err(format!("the path of {name} has {long} characters, and Windows drags no path longer than {MAX_PATH}"));
    }
    let real = std::fs::canonicalize(&path).map_err(|_| format!("{name} is not on this computer"))?;
    if !real.starts_with(&root) || !real.is_file() {
        return Err(no());
    }
    Ok(path.components().collect())
}

/// The data of a page's own drag types, as Chromium keeps it (a pickle: its size, how many,
/// then each text with its length, filled up to four bytes).
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn custom_mime(pairs: &[(&str, &str)]) -> Vec<u8> {
    let mut body = Vec::new();
    body.extend((pairs.len() as u32).to_le_bytes());
    for text in pairs.iter().flat_map(|(a, b)| [a, b]) {
        let wide: Vec<u16> = text.encode_utf16().collect();
        body.extend((wide.len() as u32).to_le_bytes());
        body.extend(wide.iter().flat_map(|w| w.to_le_bytes()));
        while body.len() % 4 != 0 {
            body.push(0);
        }
    }
    let mut out = (body.len() as u32).to_le_bytes().to_vec();
    out.extend(body);
    out
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DragEnd {
    /// Let go of over something that took it. False: nothing happened.
    pub dropped: bool,
}

/// Copy and link. A move is not among them.
#[cfg(windows)]
pub(crate) const EFFECTS: u32 = 1 | 4;

/// Whether a drag goes on (0), was let go of, or is called off.
#[cfg(windows)]
pub(crate) fn goes_on(escape: bool, keys: u32) -> i32 {
    const LEFT: u32 = 1;
    const RIGHT: u32 = 2;
    if escape || keys & RIGHT != 0 {
        0x40101
    } else if keys & LEFT == 0 {
        0x40100
    } else {
        0
    }
}

#[cfg(windows)]
pub(crate) mod win {
    use std::os::windows::ffi::OsStrExt;
    use std::path::PathBuf;

    use windows::core::{implement, w, HRESULT, PCWSTR};
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::Com::{IDataObject, DVASPECT_CONTENT, FORMATETC, STGMEDIUM, STGMEDIUM_0, TYMED_HGLOBAL};
    use windows::Win32::System::DataExchange::RegisterClipboardFormatW;
    use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};
    use windows::Win32::System::Ole::{IDropSource, IDropSource_Impl, OleInitialize, DROPEFFECT};
    use windows::Win32::System::SystemServices::MODIFIERKEYS_FLAGS;
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON};
    use windows::Win32::UI::Shell::Common::ITEMIDLIST;
    use windows::Win32::UI::Shell::{BHID_DataObject, ILCreateFromPathW, ILFree, SHCreateShellItemArrayFromIDLists, SHDoDragDrop};
    use windows::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_SWAPBUTTON};

    struct Ids(Vec<*mut ITEMIDLIST>);
    impl Drop for Ids {
        fn drop(&mut self) {
            for id in &self.0 {
                // SAFETY: each came from ILCreateFromPathW and is freed once.
                unsafe { ILFree(Some(*id)) };
            }
        }
    }

    /// Windows's own data object for these files, marked as ours.
    pub(crate) fn data(paths: &[PathBuf], mark: &str) -> Result<IDataObject, String> {
        let no = |e: windows::core::Error| e.message();
        let mut ids = Ids(Vec::new());
        // SAFETY: every pointer is to something that outlives its call; the memory that is
        // handed over with SetData (fRelease) belongs to the data object from then on.
        unsafe {
            for p in paths {
                // The shell reads no forward slashes.
                let p: PathBuf = p.components().collect();
                let wide: Vec<u16> = p.as_os_str().encode_wide().chain([0]).collect();
                let id = ILCreateFromPathW(PCWSTR(wide.as_ptr()));
                if id.is_null() {
                    return Err(format!("Windows has no item for {}", p.file_name().unwrap_or_default().to_string_lossy()));
                }
                ids.0.push(id);
            }
            let list: Vec<*const ITEMIDLIST> = ids.0.iter().map(|id| id.cast_const()).collect();
            let data: IDataObject = SHCreateShellItemArrayFromIDLists(&list).and_then(|a| a.BindToHandler(None, &BHID_DataObject)).map_err(no)?;

            // Without the mark Helios would take its own files for new ones: no drag then.
            put(&data, w!("Chromium Web Custom MIME Data Format"), &super::custom_mime(&[(super::MARK, mark)]))?;
            // Of what is allowed. A target may still make links by itself, with Ctrl and Shift.
            put(&data, w!("Preferred DropEffect"), &1u32.to_le_bytes())?;
            Ok(data)
        }
    }

    /// More on a data object, under a format of this name.
    fn put(data: &IDataObject, format: PCWSTR, bytes: &[u8]) -> Result<(), String> {
        let no = |e: windows::core::Error| e.message();
        // SAFETY: the memory is ours until SetData takes it (fRelease), and as long as it is
        // written to; the rest outlives its call.
        unsafe {
            let mem = GlobalAlloc(GMEM_MOVEABLE, bytes.len()).map_err(no)?;
            let at = GlobalLock(mem) as *mut u8;
            if at.is_null() {
                return Err("there is no memory for it".into());
            }
            std::ptr::copy_nonoverlapping(bytes.as_ptr(), at, bytes.len());
            let _ = GlobalUnlock(mem);
            let format = FORMATETC { cfFormat: RegisterClipboardFormatW(format) as u16, ptd: std::ptr::null_mut(), dwAspect: DVASPECT_CONTENT.0, lindex: -1, tymed: TYMED_HGLOBAL.0 as u32 };
            let medium = STGMEDIUM { tymed: TYMED_HGLOBAL.0 as u32, u: STGMEDIUM_0 { hGlobal: mem }, pUnkForRelease: Default::default() };
            data.SetData(&format, &medium, true).map_err(no)
        }
    }

    #[implement(IDropSource)]
    struct Source;

    impl IDropSource_Impl for Source_Impl {
        fn QueryContinueDrag(&self, escape: windows::core::BOOL, keys: MODIFIERKEYS_FLAGS) -> HRESULT {
            HRESULT(super::goes_on(escape.as_bool(), keys.0))
        }
        fn GiveFeedback(&self, _effect: DROPEFFECT) -> HRESULT {
            HRESULT(0x40102) // the pointers of Windows
        }
    }

    /// The button is down now, by the mouse itself: this thread's own idea of it is behind,
    /// as the page has the mouse.
    fn held() -> bool {
        // SAFETY: plain calls.
        unsafe {
            let key = if GetSystemMetrics(SM_SWAPBUTTON) != 0 { VK_RBUTTON } else { VK_LBUTTON };
            GetAsyncKeyState(key.0 as i32) < 0
        }
    }

    /// Windows's drag, until it ends. On the thread of the window.
    pub(super) fn run(window: isize, paths: &[PathBuf], mark: &str) -> Result<bool, String> {
        // Let go of meanwhile: it would be dropped at once on whatever is there.
        if !held() {
            return Ok(false);
        }
        // SAFETY: the window lives as long as its thread runs this; COM is set up for drags on it.
        unsafe {
            let _ = OleInitialize(None);
            let data = data(paths, mark)?;
            let source: IDropSource = Source.into();
            match SHDoDragDrop(Some(HWND(window as *mut _)), &data, &source, DROPEFFECT(super::EFFECTS)) {
                Ok(effect) => Ok(effect.0 != 0),
                Err(e) => Err(e.message()),
            }
        }
    }
}

/// Drag these files (places under the Helios folder) out of the window, with the button
/// that is down. Answers when it is over. `mark`: what Helios itself reads when they come back.
#[tauri::command]
pub async fn vault_drag_out(window: tauri::WebviewWindow, state: State<'_, Arc<BridgeState>>, files: Vec<String>, mark: String) -> Result<DragEnd, String> {
    let root = state.helios_folder().ok_or("no Helios folder is chosen")?;
    enough(&files)?;
    if mark.len() > 64 * 1024 {
        return Err("too much was said about the files".into());
    }
    let paths = tauri::async_runtime::spawn_blocking(move || files.iter().map(|f| resolve(&root, f)).collect::<Result<Vec<_>, _>>())
        .await
        .map_err(|e| e.to_string())??;
    drag(window, paths, mark).await
}

#[cfg(windows)]
async fn drag(window: tauri::WebviewWindow, paths: Vec<PathBuf>, mark: String) -> Result<DragEnd, String> {
    use std::sync::atomic::{AtomicBool, Ordering};
    // One at a time: a drag inside a drag would never end.
    static UNDER_WAY: AtomicBool = AtomicBool::new(false);
    struct Over;
    impl Drop for Over {
        fn drop(&mut self) {
            UNDER_WAY.store(false, Ordering::SeqCst);
        }
    }
    if UNDER_WAY.swap(true, Ordering::SeqCst) {
        return Err("a drag is under way".into());
    }
    let over = Over;
    let hwnd = window.hwnd().map_err(|e| e.to_string())?.0 as isize;
    let (tx, rx) = tokio::sync::oneshot::channel();
    window
        .run_on_main_thread(move || {
            let _over = over;
            let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| win::run(hwnd, &paths, &mark))).unwrap_or_else(|_| Err("it failed".into()));
            let _ = tx.send(r);
        })
        .map_err(|e| e.to_string())?;
    let dropped = rx.await.map_err(|_| "the window is gone".to_string())??;
    Ok(DragEnd { dropped })
}

#[cfg(not(windows))]
async fn drag(_window: tauri::WebviewWindow, _paths: Vec<PathBuf>, _mark: String) -> Result<DragEnd, String> {
    Err("only on Windows".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Dir(PathBuf);
    impl Dir {
        fn new(name: &str) -> Self {
            let d = std::env::temp_dir().join(format!("helios-drag-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&d);
            std::fs::create_dir_all(d.join("Helios").join("CAR1")).unwrap();
            Dir(d)
        }
        fn put(&self, rel: &str) -> PathBuf {
            let p = self.0.join(rel);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(&p, b"x").unwrap();
            p
        }
        fn root(&self) -> String {
            self.0.join("Helios").to_string_lossy().replace('\\', "/")
        }
    }
    impl Drop for Dir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn only_files_inside_the_helios_folder_are_handed_out() {
        let d = Dir::new("inside");
        d.put("Helios/CAR1/Tab.SLDPRT");
        d.put("secret.txt");
        d.put("Helios2/CAR1/Tab.SLDPRT");
        let r = d.root();
        let ok = resolve(&r, "CAR1/Tab.SLDPRT").unwrap();
        assert!(ok.is_file() && ok.starts_with(d.0.join("Helios")), "{ok:?}");
        let abs = d.0.join("secret.txt").to_string_lossy().to_string();
        for bad in [
            "../secret.txt", "CAR1/../../secret.txt", "CAR1\\..\\..\\secret.txt", "./CAR1/Tab.SLDPRT", "CAR1//Tab.SLDPRT", "", "/secret.txt", "\\secret.txt", "//server/share/x",
            "../Helios2/CAR1/Tab.SLDPRT", "CAR1", "CAR1/Gone.SLDPRT", "CAR1/Tab.SLDPRT:stream", abs.as_str(), "CAR1/Tab.SLDPRT\0x",
        ] {
            assert!(resolve(&r, bad).is_err(), "handed out {bad:?}");
        }
        // No folder, or a whole drive, is no Helios folder.
        for root in ["", "C:/", "C:\\", "/"] {
            assert!(resolve(root, "Windows/notepad.exe").is_err(), "from {root:?}");
        }
    }

    #[test]
    fn what_is_refused_says_why() {
        let d = Dir::new("why");
        d.put("Helios/CAR1/Tab.SLDPRT");
        let whole = if cfg!(windows) { "C:/" } else { "/" };
        assert_eq!(resolve(whole, "x").unwrap_err(), "the Helios folder is a whole drive");
        assert_eq!(resolve(&d.root(), "CAR1/Gone.SLDPRT").unwrap_err(), "Gone.SLDPRT is not on this computer");
        assert_eq!(resolve(&d.root(), "CAR1").unwrap_err(), "CAR1 is no file of the Helios folder");
        let long = format!("CAR1/{}.SLDPRT", "x".repeat(255));
        assert!(resolve(&d.root(), &long).unwrap_err().ends_with("characters, and Windows drags no path longer than 259"), "{}", resolve(&d.root(), &long).unwrap_err());
        assert_eq!(enough(&vec!["a".to_string(); 501]).unwrap_err(), "these are 501 files, and 500 can be dragged at a time");
        assert_eq!(enough(&[]).unwrap_err(), "there is no file to drag");
        assert!(enough(&vec!["a".to_string(); 500]).is_ok());
    }

    #[test]
    fn a_link_out_of_the_folder_is_not_followed() {
        let d = Dir::new("link");
        let secret = d.put("secret/out.SLDPRT");
        let dir = d.0.join("Helios").join("CAR1").join("link");
        #[cfg(windows)]
        let made = std::process::Command::new("cmd").args(["/C", "mklink", "/J"]).arg(&dir).arg(secret.parent().unwrap()).output().map(|o| o.status.success()).unwrap_or(false);
        #[cfg(unix)]
        let made = std::os::unix::fs::symlink(secret.parent().unwrap(), &dir).is_ok();
        assert!(made && dir.join("out.SLDPRT").is_file(), "the link was not made");
        assert!(resolve(&d.root(), "CAR1/link/out.SLDPRT").is_err());
        #[cfg(windows)]
        let _ = std::fs::remove_dir(&dir);
    }

    #[test]
    fn the_mark_is_in_the_form_the_window_reads() {
        // A Chromium pickle: its size, how many, then each text with its length, in fours.
        let b = custom_mime(&[("a/b", "[\"x\"]")]);
        let u = |at: usize| u32::from_le_bytes(b[at..at + 4].try_into().unwrap()) as usize;
        assert_eq!(u(0), b.len() - 4, "its own size");
        assert_eq!(u(4), 1);
        assert_eq!(u(8), 3);
        let text = |at: usize, n: usize| String::from_utf16(&b[at..at + n * 2].chunks(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect::<Vec<_>>()).unwrap();
        assert_eq!(text(12, 3), "a/b");
        // Six bytes, filled up to eight.
        assert_eq!(u(20), 5);
        assert_eq!(text(24, 5), "[\"x\"]");
        assert_eq!(b.len() % 4, 0);
    }

    #[cfg(windows)]
    #[test]
    fn a_move_is_never_among_what_is_allowed() {
        assert_eq!(EFFECTS & 2, 0);
        // As the pane: copy and link.
        assert_eq!(EFFECTS, 5);
    }

    #[cfg(windows)]
    #[test]
    fn it_ends_as_windows_says() {
        const DROP: i32 = 0x40100;
        const CANCEL: i32 = 0x40101;
        assert_eq!(goes_on(false, 1), 0);
        assert_eq!(goes_on(true, 1), CANCEL);
        assert_eq!(goes_on(false, 3), CANCEL, "the other button as well");
        assert_eq!(goes_on(false, 0), DROP);
    }

    #[cfg(windows)]
    #[test]
    fn the_files_are_handed_over_as_explorer_does_and_marked_as_ours() {
        use windows::core::w;
        use windows::Win32::System::Com::{DVASPECT_CONTENT, FORMATETC, TYMED_HGLOBAL};
        use windows::Win32::System::DataExchange::RegisterClipboardFormatW;
        use windows::Win32::System::Memory::{GlobalLock, GlobalSize, GlobalUnlock};
        use windows::Win32::System::Ole::{OleInitialize, ReleaseStgMedium};
        use windows::Win32::UI::Shell::{DragQueryFileW, HDROP};
        let d = Dir::new("data");
        let paths = [d.put("Helios/CAR1/Tab é.SLDPRT"), d.put("Helios/CAR1/Frame.SLDASM")];
        unsafe {
            let _ = OleInitialize(None);
            let o = win::data(&paths, "[\"f1\"]").unwrap();
            let f = |cf: u16| FORMATETC { cfFormat: cf, ptd: std::ptr::null_mut(), dwAspect: DVASPECT_CONTENT.0, lindex: -1, tymed: TYMED_HGLOBAL.0 as u32 };
            let mut m = o.GetData(&f(15)).unwrap();
            let drop = HDROP(m.u.hGlobal.0);
            let n = DragQueryFileW(drop, u32::MAX, None);
            let got: Vec<PathBuf> = (0..n)
                .map(|i| {
                    let mut b = [0u16; 1024];
                    let len = DragQueryFileW(drop, i, Some(&mut b)) as usize;
                    PathBuf::from(String::from_utf16_lossy(&b[..len]))
                })
                .collect();
            ReleaseStgMedium(&mut m);
            // The same files: Windows spells a short name (RUNNER~1) out.
            let real = |v: &[PathBuf]| v.iter().map(|p| std::fs::canonicalize(p).unwrap()).collect::<Vec<_>>();
            assert_eq!(real(&got), real(&paths));
            assert!(o.QueryGetData(&f(RegisterClipboardFormatW(w!("Shell IDList Array")) as u16)).is_ok());
            let mut m = o.GetData(&f(RegisterClipboardFormatW(w!("Preferred DropEffect")) as u16)).expect("prefers nothing");
            let want = *(GlobalLock(m.u.hGlobal) as *const u32);
            let _ = GlobalUnlock(m.u.hGlobal);
            ReleaseStgMedium(&mut m);
            assert_eq!(want, 1, "a copy");
            let mark = f(RegisterClipboardFormatW(w!("Chromium Web Custom MIME Data Format")) as u16);
            let mut m = o.GetData(&mark).expect("not marked as ours");
            let at = GlobalLock(m.u.hGlobal) as *const u8;
            let bytes = std::slice::from_raw_parts(at, GlobalSize(m.u.hGlobal)).to_vec();
            let _ = GlobalUnlock(m.u.hGlobal);
            ReleaseStgMedium(&mut m);
            let want = custom_mime(&[(MARK, "[\"f1\"]")]);
            assert_eq!(&bytes[..want.len()], &want[..]);
            assert!(win::data(&[d.0.join("gone.SLDPRT")], "[]").is_err());
        }
    }
}
