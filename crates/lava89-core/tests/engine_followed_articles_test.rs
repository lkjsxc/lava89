#![allow(clippy::expect_used)]
mod engine_review_support;
use engine_review_support::{accept, output};
use lava89_core::engine::{Engine, wire::Session};
use lava89_protocol::{
    EventTemplate, NostrEvent, SecretKeyBytes, finalize_event, generate_secret_key,
};
use serde_json::{Value, json};

fn sign(key: &SecretKeyBytes, at: u64, kind: u64, tags: Value) -> NostrEvent {
    finalize_event(
        &EventTemplate {
            pubkey: None,
            created_at: at,
            kind,
            content: "body".into(),
            tags: serde_json::from_value(tags).expect("tags"),
        },
        key,
    )
    .expect("fixture")
}
fn article(key: &SecretKeyBytes, at: u64, d: &str) -> NostrEvent {
    sign(key, at, 30023, json!([["d", d], ["title", d]]))
}
fn window(e: &mut Engine, s: &mut Session, anchor: Value, after: usize) -> Vec<Value> {
    accept(
        s,
        e,
        json!({"t":"window","sub":"a","anchor":anchor,"before":0,"after":after}),
        100_000,
    );
    output(s, e)
        .into_iter()
        .rev()
        .find(|r| r["t"] == "rows" && r["sub"] == "a")
        .expect("window rows")["rows"]
        .as_array()
        .expect("rows")
        .clone()
}
fn ids(rows: &[Value]) -> Vec<&str> {
    rows.iter().map(|r| r["id"].as_str().expect("id")).collect()
}
#[test]
fn followed_articles_select_latest_only_and_page_through_deletion_and_mute() {
    let reader = generate_secret_key();
    let writer = generate_secret_key();
    let muted = generate_secret_key();
    let stranger = generate_secret_key();
    let old = article(&writer, 10, "first");
    let new = article(&writer, 40, "first");
    let second = article(&writer, 30, "second");
    let third = article(&writer, 20, "third");
    let covered = article(&muted, 25, "muted");
    let outside = article(&stranger, 50, "outside");
    let own = article(&reader, 51, "own");
    let list = sign(
        &reader,
        5,
        3,
        json!([["p", new.pubkey], ["p", covered.pubkey], ["p", own.pubkey]]),
    );
    let mute = sign(&reader, 6, 10000, json!([["p", covered.pubkey]]));
    let draft = sign(&writer, 60, 30024, json!([["d", "draft"]]));
    let note = sign(&writer, 61, 1, json!([]));
    let mut e = Engine::new();
    let mut s = Session::default();
    for event in [
        &list, &mute, &new, &old, &second, &third, &covered, &outside, &own, &draft, &note,
    ] {
        e.store.insert(event.clone(), None);
    }
    accept(
        &mut s,
        &mut e,
        json!({"t":"open","sub":"a","query":{"source":"home","show":"articles","account":own.pubkey,"notifications":true}}),
        100_000,
    );
    let rows = window(&mut e, &mut s, json!("top"), 2);
    assert_eq!(ids(&rows), [new.id.as_str(), second.id.as_str()]);
    assert!(rows.iter().all(|r| r.get("readingAt").is_none()));
    let rows = window(&mut e, &mut s, json!({"key":covered.id}), 2);
    assert_eq!(ids(&rows), [covered.id.as_str(), third.id.as_str()]);
    assert_eq!(rows[0]["hidden"]["reason"], "muted-person");
    assert!(rows[0].get("article").is_none());
    let deleted = sign(
        &writer,
        70,
        5,
        json!([["a", format!("30023:{}:first", new.pubkey)], ["e", new.id]]),
    );
    e.store.insert(deleted, None);
    let rows = window(&mut e, &mut s, json!("top"), 20);
    assert_eq!(
        ids(&rows),
        [second.id.as_str(), covered.id.as_str(), third.id.as_str()]
    );
}

#[test]
fn known_empty_follow_list_finishes_without_article_requests() {
    let reader = generate_secret_key();
    let list = sign(&reader, 5, 3, json!([]));
    let mut e = Engine::new();
    let mut s = Session::default();
    let relay = "wss://fixture.local/";
    e.store.insert(list.clone(), None);
    e.network.configure(vec![relay.into()], 0);
    accept(
        &mut s,
        &mut e,
        json!({"t":"open","sub":"a","query":{"source":"home","show":"articles","account":list.pubkey}}),
        100_000,
    );
    e.network.connected(relay, 100_010);
    let messages = output(&mut s, &mut e);
    let rows = messages
        .iter()
        .find(|r| r["t"] == "rows" && r["sub"] == "a")
        .expect("rows");
    assert_eq!(rows["rows"], json!([]));
    assert_eq!(rows["atBottom"], true);
    e.network.tick(100_100);
    for frame in engine_review_support::frames(&mut e) {
        if frame[0] == "REQ" {
            assert!(
                frame.as_array().expect("REQ")[2..]
                    .iter()
                    .all(|f| f["kinds"] != json!([30023]))
            );
        }
    }
}

#[test]
fn followed_articles_batch_all_authors_into_one_live_filter_on_a_single_relay() {
    let reader = generate_secret_key();
    let writers = (0..12)
        .map(|i| article(&generate_secret_key(), 20 + i, "post").pubkey)
        .collect::<Vec<_>>();
    let list = sign(
        &reader,
        5,
        3,
        json!(writers.iter().map(|p| vec!["p", p]).collect::<Vec<_>>()),
    );
    let mut e = Engine::new();
    let mut s = Session::default();
    let relay = "wss://fixture.local/";
    e.store.insert(list.clone(), None);
    e.network.configure(vec![relay.into()], 100_000);
    e.network
        .relay_information(relay, r#"{"limitation":{"max_filters":8}}"#);
    accept(
        &mut s,
        &mut e,
        json!({"t":"open","sub":"a","query":{"source":"home","show":"articles","account":list.pubkey}}),
        100_000,
    );
    e.network.connected(relay, 100_010);
    let mut article_requests = 0;
    let mut expected = writers;
    expected.sort();
    for now in (100_010..105_000).step_by(100) {
        e.tick(now);
        for frame in engine_review_support::frames(&mut e) {
            if frame[0] != "REQ" {
                continue;
            }
            for filter in &frame.as_array().expect("REQ")[2..] {
                if filter["kinds"] == json!([30023]) {
                    article_requests += 1;
                    assert_eq!(filter["authors"], json!(expected));
                    assert!(
                        filter["limit"]
                            .as_u64()
                            .is_some_and(|n| (1..=200).contains(&n))
                    );
                }
            }
            e.network
                .message(relay, &json!(["EOSE", frame[1]]).to_string(), now);
        }
    }
    assert_eq!(article_requests, 1);
}

#[test]
fn article_hub_search_checks_metadata_and_picks_group_reactions() {
    use lava89_core::engine::activity_data::Request;

    let reader = generate_secret_key();
    let follower = generate_secret_key();
    let author = generate_secret_key();
    let low = article(&author, 10, "First topic");
    let high = article(&author, 20, "Latest title");
    let note = sign(&author, 25, 1, json!([]));
    let reaction = |target: &NostrEvent, at| {
        sign(
            &follower,
            at,
            7,
            json!([["e", target.id], ["p", target.pubkey]]),
        )
    };
    let followed = reaction(&low, 30);
    let last = reaction(&high, 35);
    let unrelated = reaction(&note, 40);
    let list = sign(&reader, 5, 3, json!([["p", followed.pubkey]]));
    let mut e = Engine::new();
    let mut s = Session::default();
    for event in [&low, &high, &note, &followed, &last, &unrelated, &list] {
        e.store.insert(event.clone(), None);
    }
    accept(
        &mut s,
        &mut e,
        json!({"t":"open","sub":"a","query":{"source":"search","show":"articles","text":"Latest"}}),
        100_000,
    );
    assert_eq!(
        ids(&window(&mut e, &mut s, json!("top"), 20)),
        [high.id.as_str()]
    );
    let request: Request =
        serde_json::from_value(json!({"kind":"article-picks","account":list.pubkey}))
            .expect("activity query");
    let results = e.ask_activity(0, "articles".into(), request, 100_000);
    assert_eq!(ids(&results.rows), [high.id.as_str(), low.id.as_str()]);
}
