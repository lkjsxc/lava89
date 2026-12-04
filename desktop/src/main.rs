#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if let Some(result) = lava89_desktop::profile_platform::cli() {
        if result.is_err() {
            eprintln!("lava89: profile transfer failed; the old data is unchanged");
            std::process::exit(1);
        }
        return;
    }
    #[cfg(target_os = "linux")]
    if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
        // Some Linux graphics drivers leave the WebKitGTK surface blank with DMA-BUF.
        // SAFETY: This is before Tauri or WebKit starts any threads.
        unsafe { std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1") };
    }
    lava89_desktop::run();
}
