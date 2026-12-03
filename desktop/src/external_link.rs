use super::{WINDOW, local};
use tauri::{Manager, Url, Webview, Wry};
use tauri_plugin_opener::OpenerExt;

fn external_http(raw: &str) -> Option<Url> {
    let url = Url::parse(raw).ok()?;
    (matches!(url.scheme(), "http" | "https")
        && url.host_str().is_some_and(|host| host != "tauri.localhost")
        && url.username().is_empty()
        && url.password().is_none())
    .then_some(url)
}

#[tauri::command]
pub fn open_external(webview: Webview<Wry>, url: String) -> Result<(), String> {
    if webview.label() != WINDOW || !webview.url().is_ok_and(|url| local(&url)) {
        return Err("Invalid external-link caller".into());
    }
    let target = external_http(&url).ok_or("Invalid external link")?;
    webview
        .app_handle()
        .opener()
        .open_url(target.as_str(), None::<&str>)
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn external_http_preserves_destination_and_rejects_other_schemes() {
        for input in [
            "https://x.com/a/status/3?s=12&t=a%2Fb#photo",
            "https://mobile.twitter.com/a/status/3",
            "http://example.org:8080/path",
        ] {
            assert_eq!(external_http(input).unwrap().as_str(), input);
        }
        for input in [
            "/local",
            "tauri://localhost/",
            "https://tauri.localhost/",
            "https://user:pass@host.example/",
            "nostr:note1abc",
            "mailto:test@example.org",
            "file:///tmp/file",
            "javascript:alert(1)",
        ] {
            assert!(external_http(input).is_none(), "{input}");
        }
    }
}
