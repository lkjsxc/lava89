//! "Alice and 3 others reposted": the named reposter is the latest one, on ordinary and time windows alike.
#![allow(clippy::expect_used, clippy::unwrap_used)]
mod engine_review_support;
use engine_review_support::{accept, event, output};
use lava89_core::engine::{Engine, wire::Session};
use lava89_protocol::{EventTemplate, SecretKeyBytes, finalize_event, generate_secret_key};
use serde_json::{Value, json};

fn repost(
    key: &SecretKeyBytes,
    at: u64,
    note: &lava89_protocol::NostrEvent,
) -> lava89_protocol::NostrEvent {
    let tags = vec![
        vec!["e".into(), note.id.clone(), "ws://127.0.0.1:1".into()],
        vec!["p".into(), note.pubkey.clone()],
    ];
    let template = EventTemplate {
        pubkey: None,
        created_at: at,
        kind: 6,
        content: String::new(),
        tags,
    };
    finalize_event(&template, key).unwrap()
}

/// Four followed people repost one old note over time; the smallest pubkey reposted first and the
/// largest last, so pubkey order and time order disagree on who comes first.
fn fixture() -> (Engine, String, Vec<String>) {
    let mut keys: Vec<_> = (0..4)
        .map(|_| {
            let key = generate_secret_key();
            let probe = finalize_event(
                &EventTemplate {
                    pubkey: None,
                    created_at: 1,
                    kind: 1,
                    content: String::new(),
                    tags: vec![],
                },
                &key,
            )
            .unwrap();
            (probe.pubkey, key)
        })
        .collect();
    keys.sort_by(|a, b| a.0.cmp(&b.0));
    let mut e = Engine::new();
    let note = event(1_600_000_000, 1, "old original", vec![]);
    e.store.insert(note.clone(), None);
    for (i, (_, key)) in keys.iter().enumerate() {
        e.store
            .insert(repost(key, 1_700_000_000 + i as u64 * 60, &note), None);
    }
    // The second reposter reposts again later than everyone: one actor, their latest act counts.
    e.store
        .insert(repost(&keys[1].1, 1_700_000_500, &note), None);
    let tags = keys
        .iter()
        .map(|(pubkey, _)| vec!["p".to_string(), pubkey.clone()])
        .collect();
    let follows = event(1_760_000_000, 3, "", tags);
    e.store.insert(follows.clone(), None);
    let latest_first = [1, 3, 2, 0].iter().map(|&i| keys[i].0.clone()).collect();
    (e, follows.pubkey, latest_first)
}

fn reposted_by(out: &[Value]) -> Value {
    out.iter()
        .rev()
        .filter(|r| r["t"] == "rows")
        .flat_map(|r| r["rows"].as_array().cloned().unwrap_or_default())
        .find(|row| row["kind"] == "note" && row.get("repostedBy").is_some())
        .expect("reposted row")["repostedBy"]
        .clone()
}

#[test]
fn the_named_reposter_is_the_latest_on_ordinary_and_time_windows() {
    let (mut e, account, latest_first) = fixture();
    for anchor in [json!("top"), json!({"at": 1_800_000_000_000u64})] {
        let mut s = Session::default();
        let query = json!({"source":"home","account":account});
        accept(
            &mut s,
            &mut e,
            json!({"t":"open","sub":"s","query":query}),
            0,
        );
        output(&mut s, &mut e);
        let window = json!({"t":"window","sub":"s","anchor":anchor,"before":3,"after":3});
        accept(&mut s, &mut e, window, 1);
        let by = reposted_by(&output(&mut s, &mut e));
        let actors: Vec<_> = by["actors"]
            .as_array()
            .expect("actors")
            .iter()
            .map(|a| a["pubkey"].as_str().unwrap().to_owned())
            .collect();
        assert_eq!(actors, latest_first[..3], "{anchor}");
        assert_eq!(by["others"], 1, "{anchor}");
        assert_eq!(by["at"], 1_700_000_500_000u64, "{anchor}");
        // Each act is the named actor's own latest repost.
        assert_eq!(by["acts"][0]["at"], 1_700_000_500_000u64, "{by}");
    }
}
