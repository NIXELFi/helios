//! Reads a folder of test logs for the Paddock module. See `helios-logscan`.

use helios_logscan::{scan_folder, FolderScan, Options};

#[tauri::command]
pub async fn paddock_scan_folder(path: String, gearbox_scale: f64) -> Result<FolderScan, String> {
    if !(gearbox_scale.is_finite() && gearbox_scale > 0.0) {
        return Err("The gearbox speed scale must be above zero.".into());
    }
    tauri::async_runtime::spawn_blocking(move || scan_folder(std::path::Path::new(&path), &Options { gearbox_scale }))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scan(path: &str, scale: f64) -> Result<FolderScan, String> {
        tauri::async_runtime::block_on(paddock_scan_folder(path.into(), scale))
    }

    #[test]
    fn a_bad_scale_or_a_missing_folder_is_an_error() {
        assert!(scan(".", 0.0).is_err());
        assert!(scan(".", f64::NAN).is_err());
        assert!(scan("no/such/folder/here", 1.0).is_err());
    }

    /// `HELIOS_TEST_LOGS=<folder> cargo test -p helios-desktop paddock -- --ignored --nocapture`
    #[test]
    #[ignore = "needs a folder of real logs"]
    fn reads_a_real_folder() {
        let s = scan(&std::env::var("HELIOS_TEST_LOGS").expect("HELIOS_TEST_LOGS"), 1.0).expect("scan");
        let j = serde_json::to_value(&s).expect("json");
        println!("{} runs, first {}", j["runs"].as_array().map_or(0, Vec::len), j["runs"][0]);
        assert!(j["runs"].as_array().is_some_and(|r| !r.is_empty()));
    }
}
