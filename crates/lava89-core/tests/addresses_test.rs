use lava89_core::{
    View,
    addresses::{parse, path, public_view},
    route,
};

#[test]
fn public_paths_round_trip_without_state_or_dotted_paths() {
    for view in [
        View::Home,
        View::Global,
        View::Notifications,
        View::Accounts,
        View::Settings,
        View::Relays,
        View::Compose { reply_to: None },
        View::Profile {
            pubkey: "a".repeat(64),
        },
        View::Thread {
            id: "b".repeat(64),
            relays: vec![],
        },
        View::Search {
            query: "日本語 & English #notes".into(),
        },
    ] {
        let route = path(&view);
        assert!(!route.contains("%7B") && !route.contains("#view"));
        let (route, query) = route.split_once('?').unwrap_or((&route, ""));
        assert!(!route.contains('.'));
        assert_eq!(parse(route, query), Some(view));
    }
}

#[test]
fn invalid_and_secret_addresses_never_become_public_state() {
    assert_eq!(parse("/", ""), None);
    for (path, query) in [
        ("/what", ""),
        ("/r/relay.example", ""),
        ("/home", "theme=dark"),
        ("/search", "q=a&theme=dark"),
        ("/p/nsec1private", ""),
        ("/search", "q=nsec1private"),
    ] {
        assert_eq!(parse(path, query), Some(View::NotFound));
    }
    assert_eq!(
        path(&View::Search {
            query: "nostr:nsec1private".into()
        }),
        "/"
    );
    assert_eq!(
        path(&View::Image {
            url: "https://example.org/a.png".into()
        }),
        "/"
    );
}

#[test]
fn pasted_secrets_do_not_enter_public_views() {
    assert_eq!(
        public_view(View::Search {
            query: "nsec1private-test-marker".into(),
        }),
        View::Accounts
    );
}

#[test]
fn every_view_has_a_round_trip_link_and_malformed_public_ids_are_rejected() {
    let views = lava89_core::launcher_choices()
        .into_iter()
        .map(|c| c.view)
        .chain([
            View::Link {
                url: "https://example.org/notes?a=1&b=2".into(),
            },
            View::Image {
                url: "https://example.org/photo.jpg".into(),
            },
            View::Profile {
                pubkey: "a".repeat(64),
            },
            View::Thread {
                id: "b".repeat(64),
                relays: vec![],
            },
            View::Compose {
                reply_to: Some("c".repeat(64)),
            },
            View::Search {
                query: "日本語 & English #Rust".into(),
            },
        ]);
    for view in views {
        assert_eq!(route::decode(&route::encode(&view)), Some(view));
    }
    assert!(route::decode("invalid").is_none());
    assert!(route::decode(r#"{"kind":"profile","pubkey":"invalid"}"#).is_none());
}
