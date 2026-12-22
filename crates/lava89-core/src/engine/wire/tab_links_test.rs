#![allow(clippy::expect_used)]
use super::*;
fn parse(path: &str) -> Value {
    serde_json::from_str(&check(path).expect("valid public tab")).expect("JSON")
}
#[test]
fn public_fields_only() {
    let link = parse(
        "/t/hashtag?tag=nostr&q=hi+there&media=only&replies=0&author=alice&author=bob&from=2024-02-29&to=1709251200",
    );
    assert_eq!(link["kind"], "hashtag");
    assert_eq!(link["state"]["tag"], "nostr");
    assert_eq!(
        link["state"]["filter"],
        json!({
            "text":"hi there","media":"only","replies":false,"people":["alice","bob"],"start":"2024-02-29","end":1709251200,"open":true
        })
    );
    let link = parse("/t/global?media=future&from=2025-02-29&draft=secret&reposts=0");
    assert_eq!(
        link["state"],
        json!({"unsupportedFilters":true,"filter":{"reposts":false,"open":true}})
    );
    assert_eq!(
        parse("/t/search?q=%E6%97%A5%E6%9C%AC")["state"]["text"],
        "日本"
    );
    assert_eq!(parse("/t/global")["state"], json!({}));
}
#[test]
fn rejects_invalid_targets_and_unsupported_views() {
    for path in [
        "/t/home",
        "/t/zap",
        "/t/message",
        "/t/their-home?person=bad",
        "/t/hashtag",
        "/t/hashtag?tag=a&tag=b",
        "/t/relay?relay=wss%3A%2F%2Fu%3Ap%40example.com",
        "/t/relay?relay=https%3A%2F%2Fexample.com",
        "/t/relay?relay=wss%3A%2F%2Fexample.com%3Ftoken%3Dsecret",
    ] {
        assert!(check(path).is_none(), "{path}");
    }
    let key = "79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798";
    assert_eq!(
        parse(&format!("/t/their-home?person={key}"))["state"]["pubkey"],
        key
    );
    assert_eq!(
        parse("/t/relay?relay=wss%3A%2F%2Frelay.example")["state"]["relay"],
        "wss://relay.example/"
    );
    assert!(check(&format!("/t/global?q={}", "a".repeat(LIMIT))).is_none());
}

#[test]
fn a_tab_about_one_event_takes_only_its_kind() {
    let key = "79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798";
    for (tab, kind, field) in [
        ("stream", 30311, "id"),
        ("calendar-event", 31922, "ref"),
        ("calendar-event", 31923, "ref"),
        ("follow-pack", 39089, "address"),
    ] {
        let address = format!("{kind}:{key}:a b");
        let link = parse(&format!("/t/{tab}?address={kind}%3A{key}%3Aa+b"));
        assert_eq!(link["kind"], tab);
        assert_eq!(link["state"], json!({ field: address }));
        assert!(check(&format!("/t/{tab}?address=30023%3A{key}%3Aa")).is_none());
        assert!(check(&format!("/t/{tab}")).is_none());
    }
    assert_eq!(
        parse(&format!("/t/rhythm?person={key}&size=9"))["state"],
        json!({ "pubkey": key })
    );
}

#[test]
fn own_views_never_accept_sender_state() {
    for kind in [
        "activity",
        "notifications",
        "bookmarks",
        "messages",
        "old-messages",
        "wallet",
        "profile-edit",
        "settings",
        "account",
        "login",
        "welcome",
        "compose",
        "write",
        "articles",
        "media",
        "relays",
        "stats",
        "docs",
        "emojis",
        "channels",
        "napplets",
        "live",
        "badges",
        "calendar",
        "check",
        "follow-care",
        "follow-packs",
        "my-activity",
        "trending",
        "zaps",
    ] {
        assert_eq!(
            parse(&format!(
                "/t/{kind}?id=private&draft=secret&person=sender&filter=private"
            ))["state"],
            json!({})
        );
    }
    assert_eq!(
        parse("/t/napplet?bundle=clock")["state"],
        json!({"id":"clock"})
    );
    assert!(check("/t/napplet?bundle=unknown").is_none());
    assert!(check("/t/thread?ref=nsec1secret").is_none());
}
