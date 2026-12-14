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
    assert_eq!(chat_activity(&tags), Some(coordinate.clone()));
    assert_eq!(
        chat_tags(&coordinate, None)[0],
        tag(&["a", &coordinate, "", "root"])
    );
}

fn proof(secret: &keys::SecretKey, coordinate: &str) -> String {
    let digest: [u8; 32] = Sha256::digest(coordinate.as_bytes()).into();
    crate::hex(&secret.sign(&digest, &[7; 32]).expect("sign"))
}

#[test]
fn a_named_host_is_a_claim_until_its_proof_verifies() {
    let host = keys::SecretKey::from_bytes([3; 32]).expect("key");
    let other = keys::SecretKey::from_bytes([4; 32]).expect("key");
    let coordinate = format!("30311:{GUEST}:show-1");
    let good = proof(&host, &coordinate);
    let read = |proof: &str| {
        let tags = vec![
            tag(&["d", "show-1"]),
            tag(&["p", &host.public_key(), "", "Host", proof]),
        ];
        parse(&tags).expect("d").participants[0].clone()
    };
    // A valid proof over this coordinate confirms the host; nothing else does.
    assert!(read(&good).proven(&coordinate));
    assert!(!read("").proven(&coordinate), "missing proof");
    assert!(!read("zz").proven(&coordinate), "malformed proof");
    assert!(
        !read(&proof(&other, &coordinate)).proven(&coordinate),
        "someone else signed"
    );
    let elsewhere = format!("30311:{GUEST}:show-2");
    assert!(
        !read(&proof(&host, &elsewhere)).proven(&coordinate),
        "proof for another stream"
    );
    assert!(
        !read(&good).proven(&elsewhere),
        "replayed onto another stream"
    );
}

#[test]
fn a_repeated_participant_keeps_its_first_role() {
    let tags = vec![
        tag(&["d", "x"]),
        tag(&["p", GUEST, "", "Speaker"]),
        tag(&["p", GUEST, "", "Host"]),
    ];
    let a = parse(&tags).expect("d");
    assert_eq!(a.participants.len(), 1);
    assert!(
        a.host().is_none(),
        "a later Host line does not promote an earlier participant"
    );
}

#[test]
fn chat_room_is_one_valid_root_coordinate() {
    let room = format!("30311:{HOST}:show-1");
    let other = format!("30311:{GUEST}:show-1");
    let a = |value: &str, marker: &str| tag(&["a", value, "", marker]);
    // A malformed first `a` no longer hides the valid root behind it.
    let tags = vec![a("30311:not-a-key:x", "root"), a(&room, "root")];
    assert_eq!(chat_activity(&tags), Some(room.clone()));
    // A root marker decides over an unmarked mention.
    assert_eq!(
        chat_activity(&[a(&other, ""), a(&room, "root")]),
        Some(room.clone())
    );
    // Two different roots, or two unmarked rooms, are ambiguous.
    assert_eq!(chat_activity(&[a(&other, "root"), a(&room, "root")]), None);
    assert_eq!(chat_activity(&[a(&other, ""), a(&room, "")]), None);
    // One spelling: keys are lowercase hex (NIP-01), so another spelling names no room.
    let upper = format!("30311:{}:show-1", HOST.to_uppercase());
    assert_eq!(chat_activity(&[a(&upper, "root")]), None);
    assert_eq!(canonical(&room), Some(room));
    let colon = format!("30311:{HOST}:a:b");
    assert_eq!(chat_activity(&[a(&colon, "root")]), Some(colon));
    assert_eq!(chat_activity(&[a("30023:x:y", "root")]), None);
}

#[test]
fn urls_with_credentials_are_dropped() {
    assert_eq!(https("https://user:pw@cdn.example/a.m3u8"), None);
    assert_eq!(https("https://user@cdn.example/a.m3u8"), None);
    assert!(https("https://cdn.example/a.m3u8").is_some());
}
