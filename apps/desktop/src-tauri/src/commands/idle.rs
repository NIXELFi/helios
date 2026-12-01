/// Seconds since anybody touched the keyboard or the mouse of this computer, in
/// any program. `None` where the system does not say: the window then counts
/// only what it sees itself.
#[tauri::command]
pub fn system_idle_secs() -> Option<u64> {
    idle()
}

#[cfg(target_os = "macos")]
fn idle() -> Option<u64> {
    #[link(name = "ApplicationServices", kind = "framework")]
    extern "C" {
        fn CGEventSourceSecondsSinceLastEventType(state: i32, event: u32) -> f64;
    }
    // Combined session state, any input event.
    let s = unsafe { CGEventSourceSecondsSinceLastEventType(0, u32::MAX) };
    (s.is_finite() && s >= 0.0).then_some(s as u64)
}

#[cfg(windows)]
fn idle() -> Option<u64> {
    #[repr(C)]
    struct LastInputInfo {
        size: u32,
        time: u32,
    }
    #[link(name = "user32")]
    extern "system" {
        fn GetLastInputInfo(info: *mut LastInputInfo) -> i32;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn GetTickCount() -> u32;
    }
    let mut info = LastInputInfo { size: std::mem::size_of::<LastInputInfo>() as u32, time: 0 };
    // The tick count wraps every 49 days: the difference does not.
    (unsafe { GetLastInputInfo(&mut info) } != 0).then(|| u64::from(unsafe { GetTickCount() }.wrapping_sub(info.time)) / 1000)
}

#[cfg(not(any(target_os = "macos", windows)))]
fn idle() -> Option<u64> {
    None
}

#[cfg(test)]
mod tests {
    #[test]
    fn answers_or_says_it_cannot() {
        assert!(super::idle().map_or(true, |s| s < 60 * 60 * 24 * 365));
    }
}
