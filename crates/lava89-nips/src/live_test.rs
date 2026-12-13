#![allow(clippy::expect_used)]
use super::*;

fn tag(parts: &[&str]) -> Tag {
    parts.iter().map(|s| (*s).to_owned()).collect()
}
const HOST: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const GUEST: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

#[test]
fn reads_the_drawn_fields() {
    let tags = vec![
        tag(&["d", "show-1"]),
        tag(&["title", "  Morning set "]),
        tag(&["summary", "Lo-fi"]),
        tag(&["image", "https://img.example/a.jpg"]),
        tag(&["streaming", "http://insecure.example/a.m3u8"]),
        tag(&["streaming", "https://cdn.example/live/a.m3u8"]),
        tag(&["recording", "javascript:alert(1)"]),
        tag(&["status", "LIVE"]),
        tag(&["starts", "1700000000"]),
        tag(&["current_participants", "42"]),
        tag(&["p", HOST, "", "Host"]),
        tag(&["p", GUEST, "wss://r.example", "Speaker"]),
        tag(&["p", &HOST.to_uppercase(), "", "Speaker"]),
        tag(&["p", "not-a-key", "", "Host"]),
        tag(&["t", "#Music"]),
        tag(&["t", "music"]),
        tag(&["relays", "wss://a.example", "http://b.example"]),
    ];
    let a = parse(&tags).expect("d tag");
    assert_eq!(a.identifier, "show-1");
    assert_eq!(a.title, "Morning set");
    assert_eq!(a.status(), Status::Live);
    assert_eq!(a.streaming, vec!["https://cdn.example/live/a.m3u8"]);
    assert_eq!(a.recording, None);
    assert_eq!(a.image.as_deref(), Some("https://img.example/a.jpg"));
    assert_eq!(a.starts, Some(1_700_000_000));
    assert_eq!(a.current, Some(42));
    assert_eq!(a.participants.len(), 2);
    assert_eq!(a.host().map(|p| p.pubkey.as_str()), Some(HOST));
    assert_eq!(a.topics, vec!["music"]);
    assert_eq!(a.relays, vec!["wss://a.example"]);
}

#[test]
fn missing_d_or_status_is_explicit() {
    assert!(parse(&[tag(&["title", "x"])]).is_none());
    let a = parse(&[tag(&["d", ""]), tag(&["status", "soon"])]).expect("empty d is valid");
    assert_eq!(a.status(), Status::Unknown);
    assert_eq!(
        parse(&[tag(&["d", "x"])]).map(|a| a.status()),
        Some(Status::Unknown)
    );
}

#[test]
fn chat_points_at_its_activity() {
    let coordinate = format!("30311:{HOST}:show-1");
    let tags = vec![
        tag(&["a", "30023:x:y"]),
        tag(&["a", &coordinate, "", "root"]),
    ];
    assert_eq!(chat_activity(&tags), Some(coordinate.as_str()));
    assert_eq!(
        chat_tags(&coordinate, None)[0],
        tag(&["a", &coordinate, "", "root"])
    );
}
