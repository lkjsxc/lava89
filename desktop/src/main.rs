#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    #[cfg(target_os = "linux")]
    if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
        // Some Linux graphics drivers leave the WebKitGTK surface blank with DMA-BUF.
        // SAFETY: This is before Tauri or WebKit starts any threads.
        unsafe { std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1") };
    }
    lkjstr_desktop::run();
}
