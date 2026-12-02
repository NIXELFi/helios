//! Locate SOLIDWORKS and whether it's currently running. All functions are
//! best-effort and return None/false rather than erroring.

use std::path::PathBuf;

/// The SOLIDWORKS install dir if installed, else None. Reads the per-machine
/// SOLIDWORKS registry (readable without admin) and confirms SLDWORKS.exe exists.
pub fn solidworks_install_dir() -> Option<PathBuf> {
    use winreg::enums::*;
    use winreg::RegKey;
    let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
    let sw = hklm.open_subkey("SOFTWARE\\SolidWorks").ok()?;
    // Prefer a "SOLIDWORKS <year>" subkey exposing Setup\SolidWorks Folder.
    for name in sw.enum_keys().flatten() {
        if let Ok(setup) = sw.open_subkey(format!("{name}\\Setup")) {
            if let Ok(folder) = setup.get_value::<String, _>("SolidWorks Folder") {
                let p = PathBuf::from(folder);
                if p.join("SLDWORKS.exe").exists() {
                    return Some(p);
                }
            }
        }
    }
    None
}

/// "SOLIDWORKS 2025" with its SLDWORKS.exe still there, oldest first.
fn installed() -> Vec<(u32, PathBuf)> {
    use winreg::enums::*;
    use winreg::RegKey;
    let Ok(sw) = RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey("SOFTWARE\\SolidWorks") else {
        return Vec::new();
    };
    let mut out: Vec<(u32, PathBuf)> = sw
        .enum_keys()
        .flatten()
        .filter_map(|name| {
            let year: u32 = name.to_ascii_uppercase().strip_prefix("SOLIDWORKS ")?.trim().parse().ok()?;
            let folder: String = sw.open_subkey(format!("{name}\\Setup")).ok()?.get_value("SolidWorks Folder").ok()?;
            let exe = PathBuf::from(folder).join("SLDWORKS.exe");
            (year > 2000 && exe.exists()).then_some((year, exe))
        })
        .collect();
    out.sort();
    out.dedup_by_key(|x| x.0);
    out
}

/// The years installed.
pub fn solidworks_years() -> Vec<u32> {
    installed().into_iter().map(|x| x.0).collect()
}

/// The newest one's SLDWORKS.exe.
pub fn newest_sldworks() -> Option<PathBuf> {
    installed().pop().map(|x| x.1)
}

/// Whether SOLIDWORKS runs, or None when that could not be found out.
pub fn sldworks_running() -> Option<bool> {
    let o = super::hidden_command("tasklist")
        .args(["/FI", "IMAGENAME eq SLDWORKS.exe", "/NH"])
        .output()
        .ok()?;
    let said = String::from_utf8_lossy(&o.stdout).to_ascii_uppercase();
    if said.contains("SLDWORKS.EXE") {
        return Some(true);
    }
    // It always says something when it worked, also when there is none.
    (o.status.success() && !said.trim().is_empty()).then_some(false)
}

/// True if a SLDWORKS.exe process is currently running.
pub fn is_sldworks_running() -> bool {
    super::hidden_command("tasklist")
        .args(["/FI", "IMAGENAME eq SLDWORKS.exe", "/NH"])
        .output()
        .map(|o| {
            String::from_utf8_lossy(&o.stdout)
                .to_ascii_uppercase()
                .contains("SLDWORKS.EXE")
        })
        .unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn running_check_does_not_panic() {
        let _ = is_sldworks_running();
    }

    #[test]
    fn install_dir_does_not_panic() {
        // Some(dir) on a box with SW installed, None otherwise — both fine.
        let _ = solidworks_install_dir();
    }
}
