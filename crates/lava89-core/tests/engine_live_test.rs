#![allow(clippy::unwrap_used, clippy::expect_used)]
//! The `live` directory and `stream` sources (NIP-53): states, order, mutes,
//! replaceable revisions, deletions, chat and the relay filters they ask for.
#[path = "engine_zaps/common/mod.rs"]
mod common;
mod engine_review_support;
use common::{event, key, tag};
use engine_review_support::{accept, output};
use lava89_core::engine::{Engine, wire};
use lava89_protocol::NostrEvent;
use serde_json::{Value, json};

const NOW: u64 = 10_000_000;
const SEC: u64 = NOW / 1000;

fn activity(author: u8, d: &str, status: &str, at: u64, extra: &[&[&str]]) -> NostrEvent {
    let mut tags = vec![
        tag(&["d", d]),
        tag(&["title", &format!("{d} title")]),
        tag(&["status", status]),
    ];
    tags.extend(extra.iter().map(|t| tag(t)));
    event(author, 30311, tags, "", at)
}
fn address(author: u8, d: &str) -> String {
    format!("30311:{}:{d}", key(author).public_key())
}
fn chat(author: u8, stream: &str, text: &str, at: u64) -> NostrEvent {
    event(
        author,
        1311,
        vec![tag(&["a", stream, "", "root"])],
        text,
        at,
    )
}
fn rows(e: &mut Engine, query: Value) -> Vec<Value> {
    e.store.advance_clock(SEC);
    let mut s = wire::Session::default();
    accept(&mut s, e, json!({"t":"open","sub":"l","query":query}), NOW);
    accept(
        &mut s,
        e,
        json!({"t":"window","sub":"l","anchor":"top","before":0,"after":100}),
        NOW,
    );
    let mut rows = vec![];
    for step in 0..30 {
        e.tick(NOW + 1 + step);
        for out in output(&mut s, e) {
            if out["t"] == "rows" {
                rows = out["rows"].as_array().cloned().unwrap_or_default();
            }
        }
    }
    rows
}
fn states(rows: &[Value]) -> Vec<(String, String)> {
    rows.iter()
        .map(|r| {
            let d = r["address"].as_str().unwrap().rsplit(':').next().unwrap();
            (d.to_owned(), r["state"].as_str().unwrap().to_owned())
        })
        .collect()
}

#[test]
fn directory_ranks_by_state_and_flags_stale_live() {
    let mut e = Engine::new();
    let host = key(9).public_key();
    for ev in [
        activity(
            1,
            "small",
            "live",
            SEC - 60,
            &[&["current_participants", "3"]],
        ),
        activity(
            2,
            "big",
            "live",
            SEC - 120,
            &[&["current_participants", "90"]],
        ),
        activity(3, "stale", "live", SEC - 7200, &[]),
        activity(4, "revived", "live", SEC - 7200, &[]),
        activity(
            5,
            "later",
            "planned",
            SEC - 10,
            &[&["starts", &(SEC + 7200).to_string()]],
        ),
        activity(
            5,
            "sooner",
            "planned",
            SEC - 10,
            &[&["starts", &(SEC + 600).to_string()]],
        ),
        activity(6, "done", "ended", SEC - 30, &[]),
        activity(
            7,
            "muted-host",
            "live",
            SEC - 5,
            &[&["p", &host, "", "Host"]],
        ),
    ] {
        e.store.insert(ev, None);
    }
    // Recent chat shows an old "live" revision is still going.
    e.store
        .insert(chat(8, &address(4, "revived"), "hi", SEC - 30), None);
    // A newer revision replaces the old one; only it is listed.
    e.store
        .insert(activity(6, "done", "ended", SEC - 20, &[]), None);
    let all = states(&rows(&mut e, json!({"source":"live"})));
    let expect = |pairs: &[(&str, &str)]| {
        pairs
            .iter()
            .map(|(a, b)| ((*a).to_owned(), (*b).to_owned()))
            .collect::<Vec<_>>()
    };
    assert_eq!(
        all,
        expect(&[
            ("big", "live"),
            ("small", "live"),
            ("muted-host", "live"),
            ("revived", "live"),
            ("sooner", "planned"),
            ("later", "planned"),
            ("stale", "quiet"),
            ("done", "ended"),
        ])
    );
    // The reader mutes the host named in a `p` tag, then the author of "small".
    let me = key(1).public_key();
    e.store
        .insert(event(1, 10000, vec![tag(&["p", &host])], "", 11), None);
    let listed = rows(&mut e, json!({"source":"live","account":me}));
    assert!(!states(&listed).iter().any(|(d, _)| d == "muted-host"));
    let big = listed.iter().find(|r| r["title"] == "big title").unwrap();
    assert_eq!(big["viewers"], 90);
    assert_eq!(big["host"]["pubkey"], key(2).public_key());
    // The author deletes "stale" by its address.
    e.store.insert(
        event(3, 5, vec![tag(&["a", &address(3, "stale")])], "", SEC - 1),
        None,
    );
    assert!(
        !states(&rows(&mut e, json!({"source":"live"})))
            .iter()
            .any(|(d, _)| d == "stale")
    );
}

#[test]
fn stream_heads_its_chat_newest_first_without_muted_people() {
    let mut e = Engine::new();
    let room = address(1, "room");
    e.store.insert(
        activity(
            1,
            "room",
            "live",
            SEC - 30,
            &[
                &["streaming", "https://cdn.example/room.m3u8"],
                &["t", "Music"],
            ],
        ),
        None,
    );
    let first = chat(2, &room, "first", SEC - 20);
    let second = chat(3, &room, "second", SEC - 10);
    let muted = chat(4, &room, "noise", SEC - 5);
    for ev in [&first, &second, &muted] {
        e.store.insert(ev.clone(), None);
    }
    e.store
        .insert(chat(2, &address(1, "other"), "elsewhere", SEC - 1), None);
    e.store.insert(
        event(2, 10000, vec![tag(&["p", &key(4).public_key()])], "", 11),
        None,
    );
    let out = rows(
        &mut e,
        json!({"source":"stream","id":room,"account":key(2).public_key()}),
    );
    assert_eq!(out[0]["kind"], "live");
    assert_eq!(out[0]["streaming"], "https://cdn.example/room.m3u8");
    assert_eq!(out[0]["topics"], json!(["music"]));
    // A muted person's message is not taken as a sign of life (anyone can post chat).
    assert_eq!(out[0]["chatAt"], (SEC - 10) * 1000);
    let chat: Vec<_> = out[1..].iter().map(|r| r["id"].clone()).collect();
    assert_eq!(chat, vec![json!(second.id), json!(first.id)]);
    assert_eq!(out[2]["own"], true);
    assert_eq!(out[2]["segments"][0]["text"], "first");
    // Not a 30311 coordinate: the session refuses the query.
    let mut s = wire::Session::default();
    let open = json!({"t":"open","sub":"x","query":{"source":"stream","id":address(1, "room").replace("30311", "30023")}});
    assert!(s.input(serde_json::from_value(open).unwrap(), &e).is_err());
}

#[test]
fn participant_count_excludes_host_and_duplicates_beyond_the_face_and_role_limits() {
    let mut e = Engine::new();
    let host = key(9).public_key();
    let mut tags = vec![
        tag(&["d", "crowd"]),
        tag(&["status", "live"]),
        tag(&["p", &host, "", "Host"]),
        tag(&["current_participants", "500"]),
        tag(&["total_participants", "900"]),
        tag(&["p", "invalid"]),
    ];
    tags.extend((0..70).map(|i| tag(&["p", &format!("{i:064x}")])));
    tags.push(tag(&["p", &format!("{:064x}", 69)]));
    e.store.insert(event(1, 30311, tags, "", SEC), None);
    for query in [
        json!({"source":"live"}),
        json!({"source":"stream","id":address(1,"crowd")}),
    ] {
        let row = &rows(&mut e, query)[0];
        assert_eq!(row["participantCount"], 70);
        assert_eq!(row["people"].as_array().unwrap().len(), 6);
        assert_eq!(row["viewers"], 500);
        assert_eq!(row["host"]["pubkey"], host);
    }
}
