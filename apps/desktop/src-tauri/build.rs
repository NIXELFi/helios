fn main() {
    // A test binary carries no manifest, so Windows gives it the old comctl32, which has
    // no TaskDialogIndirect: with the app's dialogs linked in, it does not even start
    // (STATUS_ENTRYPOINT_NOT_FOUND). Loaded when first used instead, nothing is missing.
    // Debug builds only (tests are): what ships is linked as ever.
    let is = |k: &str, v: &str| std::env::var(k).is_ok_and(|x| x == v);
    if is("CARGO_CFG_TARGET_OS", "windows") && is("CARGO_CFG_TARGET_ENV", "msvc") && is("PROFILE", "debug") {
        println!("cargo:rustc-link-arg=/DELAYLOAD:comctl32.dll");
        println!("cargo:rustc-link-arg=delayimp.lib");
    }
    tauri_build::build()
}
