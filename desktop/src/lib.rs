use tauri::http::{Uri, header};
#[cfg(desktop)]
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder, Wry};
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_opener::OpenerExt;

const WINDOW: &str = "main";
const NAPPLET_RUNNER_CSP: &str = include_str!("../../web/scripts/napplet-runner.csp");
const NATIVE_INIT: &str = include_str!("native-init.js");

fn napplet_runner(uri: &Uri) -> bool {
    let origin = (uri.scheme_str(), uri.authority().map(|a| a.as_str()));
    matches!(
        origin,
        (Some("tauri"), Some("localhost")) | (Some("http" | "https"), Some("tauri.localhost"))
    ) && uri.path() == env!("LAVA89_RUNNER_PATH")
}

// The existing Worker checks the checksum, type and payload. The shell only
// permits a bounded, single path segment; no arbitrary URL is navigable here.
fn nostr_path(url: &Url) -> Option<String> {
    if url.scheme() != "nostr"
        || !url.cannot_be_a_base()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return None;
    }
    let pointer = url.path();
    if pointer.len() > 5000
        || !pointer.bytes().all(|b| b.is_ascii_alphanumeric())
        || !["note1", "nevent1", "npub1", "nprofile1", "naddr1"]
            .iter()
            .any(|prefix| {
                pointer
                    .get(..prefix.len())
                    .is_some_and(|s| s.eq_ignore_ascii_case(prefix))
            })
    {
        return None;
    }
    Some(format!("/nostr:{pointer}"))
}

fn local(url: &Url) -> bool {
    let host = url.host_str();
    #[cfg(any(target_os = "windows", target_os = "android"))]
    let allowed = matches!(url.scheme(), "http" | "https") && host == Some("tauri.localhost");
    #[cfg(not(any(target_os = "windows", target_os = "android")))]
    let allowed = url.scheme() == "tauri" && host == Some("localhost");
    allowed && url.port().is_none() && url.username().is_empty() && url.password().is_none()
}

#[cfg(desktop)]
fn focus(app: &AppHandle<Wry>) {
    if let Some(window) = app.get_webview_window(WINDOW) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn open_link(app: &AppHandle<Wry>, url: &Url) {
    if let Some(path) = nostr_path(url) {
        if let Some(window) = app.get_webview_window(WINDOW) {
            if let Ok(mut target) = window.url() {
                if local(&target) {
                    target.set_path(&path);
                    target.set_query(None);
                    target.set_fragment(None);
                    let _ = window.navigate(target);
                }
            }
        }
        #[cfg(desktop)]
        focus(app);
    }
}

fn external(app: &AppHandle<Wry>, url: &Url) {
    if matches!(url.scheme(), "http" | "https" | "mailto") {
        let _ = app.opener().open_url(url.as_str(), None::<&str>);
    } else if url.scheme() == "nostr" {
        open_link(app, url);
    }
}

fn launch() -> tauri::Result<()> {
    let builder = tauri::Builder::default();
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| focus(app)));
    let builder = builder.plugin(tauri_plugin_deep_link::init());
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_window_state::Builder::default().build());
    #[cfg(not(feature = "profile-proof"))]
    let builder = builder.invoke_handler(tauri::generate_handler![external_link::open_external]);
    #[cfg(feature = "profile-proof")]
    let builder = builder.invoke_handler(tauri::generate_handler![
        external_link::open_external,
        profile_proof::profile_proof
    ]);
    builder
        .plugin(
            tauri_plugin_opener::Builder::new()
                .open_js_links_on_click(false)
                .build(),
        )
        .setup(|app| {
            #[cfg(desktop)]
            if app.config().identifier == "com.lkjsxc.lava89" {
                profile_platform::first_start()?;
            }
            let start = app
                .deep_link()
                .get_current()
                .ok()
                .flatten()
                .and_then(|urls| urls.iter().find_map(nostr_path))
                .unwrap_or_else(|| "/".into());
            #[cfg(feature = "profile-proof")]
            let start = profile_proof::start(start);

            let handle = app.handle().clone();
            app.deep_link().on_open_url(move |event| {
                let owner = handle.clone();
                let urls = event.urls();
                let _ = handle.run_on_main_thread(move || {
                    if let Some(url) = urls.iter().find(|u| nostr_path(u).is_some()) {
                        open_link(&owner, url);
                    }
                });
            });

            let navigation = app.handle().clone();
            let window = WebviewWindowBuilder::new(app, WINDOW, WebviewUrl::App(start.into()))
                .title("lava89")
                // The bundled shell is already offline and immutable. On a
                // custom origin SW registration is not a useful update path.
                // WebKitGTK can load the bundled module in a dedicated
                // Worker, but its SharedWorker errors on the custom origin.
                // The existing Web Locks/port host is the single-window path.
                .initialization_script(NATIVE_INIT)
                .on_web_resource_request(|request, response| {
                    if napplet_runner(request.uri()) && response.status().is_success() {
                        response.headers_mut().insert(
                            header::CONTENT_SECURITY_POLICY,
                            header::HeaderValue::from_static(NAPPLET_RUNNER_CSP.trim_ascii_end()),
                        );
                    }
                })
                .on_navigation(move |url| {
                    if local(url) || url.as_str() == "about:srcdoc" {
                        return true;
                    }
                    let owner = navigation.clone();
                    let target = url.clone();
                    let _ = navigation.run_on_main_thread(move || external(&owner, &target));
                    false
                });
            #[cfg(target_os = "android")]
            let window = window.use_https_scheme(true);
            #[cfg(desktop)]
            let window = {
                let popup = app.handle().clone();
                window.inner_size(1200., 800.).on_new_window(move |url, _| {
                    let owner = popup.clone();
                    let _ = popup.run_on_main_thread(move || {
                        if local(&url) {
                            if let Some(window) = owner.get_webview_window(WINDOW) {
                                let _ = window.navigate(url);
                            }
                        } else {
                            external(&owner, &url);
                        }
                    });
                    NewWindowResponse::Deny
                })
            };
            window.build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    if let Err(error) = launch() {
        eprintln!("lava89: {error}");
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn runner_policy_only_applies_to_the_embedded_runner() {
        let path = env!("LAVA89_RUNNER_PATH");
        for origin in [
            "tauri://localhost",
            "http://tauri.localhost",
            "https://tauri.localhost",
        ] {
            assert!(napplet_runner(&format!("{origin}{path}").parse().unwrap()));
            assert!(!napplet_runner(
                &format!("{origin}/napplet-frame-0000000000000000.html")
                    .parse()
                    .unwrap()
            ));
            assert!(!napplet_runner(
                &format!("{origin}/index.html").parse().unwrap()
            ));
        }
        assert!(!napplet_runner(
            &format!("https://elsewhere.example{path}").parse().unwrap()
        ));
    }

    #[test]
    fn paths_are_bounded_and_cannot_escape_the_app() {
        for (input, expected) in [
            ("nostr:note1abc", Some("/nostr:note1abc")),
            ("nostr:NPROFILE1ABC", Some("/nostr:NPROFILE1ABC")),
            ("nostr://note1abc", None),
            ("nostr:note1abc?url=https://evil.test", None),
            ("nostr:note1abc#frag", None),
            ("nostr:note1abc%2f..", None),
            ("https://example.org/nostr:note1abc", None),
            ("nostr:nsec1abc", None),
        ] {
            let url = Url::parse(input).unwrap();
            assert_eq!(nostr_path(&url).as_deref(), expected, "{input}");
        }
        let large = Url::parse(&format!("nostr:note1{}", "a".repeat(5000))).unwrap();
        assert!(nostr_path(&large).is_none());
    }
}
mod external_link;
#[cfg(target_os = "android")]
mod profile_android;
mod profile_archive;
#[cfg(desktop)]
pub mod profile_platform;
mod profile_tree;

#[cfg(feature = "profile-proof")]
mod profile_proof;
