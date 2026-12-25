#![allow(clippy::expect_used)]
mod engine_review_support;
use engine_review_support::{accept, output};
use lava89_core::engine::{Engine, wire::Session};
use lava89_protocol::{
    EventTemplate, NostrEvent, SecretKeyBytes, finalize_event, generate_secret_key,
};
use serde_json::{Value, json};

fn signed(key: &SecretKeyBytes, at: u64, kind: u64, text: &str, tags: Value) -> NostrEvent {
    let tags = serde_json::from_value(tags).expect("tags");
    let template = EventTemplate {
        pubkey: None,
        created_at: at,
        kind,
        content: text.into(),
        tags,
    };
    finalize_event(&template, key).expect("fixture")
}

fn publish(long_form: Value, media: Value) -> Option<Value> {
    let author = signed(&generate_secret_key(), 1, 1, "", json!([])).pubkey;
    let (mut s, mut e) = (Session::default(), Engine::new());
    let draft =
        json!({"text":"# Hi\n\n![cover](https://x.test/a.png)","longForm":long_form,"media":media});
    let what = json!({"k":"note","draft":draft});
    let act = json!({"t":"act","req":"p","action":{"a":"publish","as":author,"what":what}});
    accept(&mut s, &mut e, act, 1_700_000_000_000);
    let out = output(&mut s, &mut e);
    out.iter().find(|frame| frame["t"] == "sign").map(|sign| {
        serde_json::from_str::<Value>(sign["event"].as_str().expect("event")).expect("JSON")
    })
}

fn tags(event: &Value, name: &str) -> Vec<Value> {
    let all = event["tags"].as_array().expect("tags");
    all.iter().filter(|t| t[0] == name).cloned().collect()
}

#[test]
fn a_new_article_carries_nip23_tags_without_appending_media() {
    let form = json!({"identifier":"hello","title":" Hi ","summary":"Short","image":"https://x.test/c.png",
        "topics":["#Rust"," rust ","nostr","", "#"]});
    let media = json!([{"url":"https://x.test/a.png","type":"image","mime":"image/png"}]);
    let event = publish(form, media);
    let event = event.expect("signed");
    assert_eq!(event["kind"], 30023);
    assert_eq!(event["content"], "# Hi\n\n![cover](https://x.test/a.png)");
    assert_eq!(tags(&event, "d"), [json!(["d", "hello"])]);
    assert_eq!(tags(&event, "title"), [json!(["title", "Hi"])]);
    assert_eq!(tags(&event, "summary"), [json!(["summary", "Short"])]);
    assert_eq!(
        tags(&event, "image"),
        [json!(["image", "https://x.test/c.png"])]
    );
    let at = event["created_at"].as_u64().expect("time").to_string();
    assert_eq!(tags(&event, "published_at"), [json!(["published_at", at])]);
    assert_eq!(
        tags(&event, "t")[..2],
        [json!(["t", "Rust"]), json!(["t", "nostr"])]
    );
    assert_eq!(tags(&event, "imeta").len(), 1);
    assert_eq!(tags(&event, "client").len(), 1);
}

#[test]
fn an_edit_keeps_its_first_publication_and_a_draft_has_none() {
    let edit = json!({"identifier":"hello","publishedAt":1_600_000_000_123u64});
    let event = publish(edit, json!([]));
    let event = event.expect("signed");
    assert_eq!(
        tags(&event, "published_at"),
        [json!(["published_at", "1600000000"])]
    );
    assert!(tags(&event, "title").is_empty());
    let draft =
        json!({"identifier":"hello","publishedAt":1_600_000_000_000u64,"draft":true,"title":"Wip"});
    let event = publish(draft, json!([]));
    let event = event.expect("signed");
    assert_eq!(event["kind"], 30024);
    assert!(tags(&event, "published_at").is_empty());
    assert_eq!(tags(&event, "title"), [json!(["title", "Wip"])]);
    assert_eq!(tags(&event, "client").len(), 1);
}

#[test]
fn bad_identifiers_and_cover_schemes_are_unsupported() {
    let author = signed(&generate_secret_key(), 1, 1, "", json!([])).pubkey;
    for form in [
        json!({"identifier":" "}),
        json!({"identifier":"x".repeat(201)}),
        json!({"identifier":"a","image":"javascript:alert(1)"}),
    ] {
        let what = json!({"k":"note","draft":{"text":"body","longForm":form}});
        let act = json!({"t":"act","req":"p","action":{"a":"publish","as":author,"what":what}});
        let input = serde_json::from_value(act).expect("wire input");
        let refused = Session::default().input(input, &Engine::new()).err();
        assert_eq!(refused, Some((Some("p".into()), "unsupported")));
    }
}

fn rows(e: &mut Engine, query: Value) -> Vec<Value> {
    let mut s = Session::default();
    accept(&mut s, e, json!({"t":"open","sub":"s","query":query}), 0);
    let window = json!({"t":"window","sub":"s","anchor":"top","before":0,"after":20});
    accept(&mut s, e, window, 0);
    let out = output(&mut s, e);
    let rows = out.iter().rev().find(|r| r["t"] == "rows").expect("rows");
    let rows = rows["rows"].as_array().cloned().expect("rows");
    rows.into_iter().filter(|r| r["kind"] == "note").collect()
}

#[test]
fn article_rows_show_the_newest_revision_and_drafts_only_to_their_author() {
    let key = generate_secret_key();
    let other = generate_secret_key();
    let old = signed(&key, 1_700_000_000, 30023, "old", json!([["d", "post"]]));
    let tags = json!([
        ["d", "post"],
        ["title", "Title"],
        ["summary", "Sum"],
        ["image", "javascript:x"],
        ["published_at", "1690000000"],
        ["t", "rust"],
        ["t", "rust"],
        ["t", "Nostr"]
    ]);
    let new = signed(&key, 1_700_000_100, 30023, "Hello *world*", tags);
    let draft = signed(&key, 1_700_000_200, 30024, "wip", json!([["d", "next"]]));
    let foreign = signed(&other, 1_700_000_300, 30024, "secret", json!([["d", "x"]]));
    let mut e = Engine::new();
    for event in [&old, &new, &draft, &foreign] {
        e.store.insert(event.clone(), None);
    }
    let me = new.pubkey.clone();
    let own = rows(
        &mut e,
        json!({"source":"profile","pubkey":me,"show":"articles","account":me}),
    );
    let ids: Vec<_> = own.iter().map(|r| r["id"].clone()).collect();
    assert_eq!(ids, [json!(draft.id), json!(new.id)]);
    let article = &own[1]["article"];
    println!("{}", serde_json::to_string(article).expect("json"));
    assert_eq!(own[1]["segments"], json!([]));
    assert_eq!(own[1]["eventKind"], 30023);
    assert_eq!(article["identifier"], "post");
    assert!(
        article["address"]
            .as_str()
            .expect("naddr")
            .starts_with("naddr1")
    );
    assert_eq!(article["title"], "Title");
    assert_eq!(article["summary"], "Sum");
    assert!(article.get("image").is_none());
    assert_eq!(article["publishedAt"], 1_690_000_000_000u64);
    assert_eq!(article["topics"], json!(["rust", "Nostr"]));
    assert_eq!(article["chars"], 10);
    assert_eq!(article["source"], "Hello *world*");
    assert_eq!(
        article["blocks"],
        json!([{"k":"paragraph","inline":[{"k":"text","text":"Hello "},{"k":"text","text":"world","mark":1}]}])
    );
    assert_eq!(own[0]["article"]["draft"], true);
    let stranger = rows(
        &mut e,
        json!({"source":"profile","pubkey":me,"show":"articles"}),
    );
    assert_eq!(stranger.len(), 1);
    assert!(stranger[0]["article"].get("source").is_none());
    assert!(stranger[0]["article"].get("draft").is_none());
    let all = rows(
        &mut e,
        json!({"source":"profile","pubkey":foreign.pubkey,"show":"all"}),
    );
    assert!(all.iter().all(|row| row["id"] != json!(foreign.id)));
}

#[test]
fn a_signed_article_tells_the_page_its_id_before_any_relay_answers() {
    let key = generate_secret_key();
    let author = signed(&key, 1, 1, "", json!([])).pubkey;
    let (mut s, mut e) = (Session::default(), Engine::new());
    let form = json!({"identifier":"a","title":"A","summary":"","image":"","topics":[]});
    let what = json!({"k":"note","draft":{"text":"Words","longForm":form}});
    let act = json!({"t":"act","req":"p","action":{"a":"publish","as":author,"what":what}});
    accept(&mut s, &mut e, act, 1_700_000_000_000);
    let out = output(&mut s, &mut e);
    let sign = out.iter().find(|f| f["t"] == "sign").expect("sign");
    let draft: Value = serde_json::from_str(sign["event"].as_str().expect("event")).expect("JSON");
    let article = signed(
        &key,
        draft["created_at"].as_u64().expect("time"),
        30023,
        "Words",
        draft["tags"].clone(),
    );
    let event = serde_json::to_string(&article).expect("json");
    let answer = json!({"t":"signed","req":sign["req"],"event":event});
    accept(&mut s, &mut e, answer, 1_700_000_000_100);
    let told = json!({"t":"publish.signed","req":"p","id":article.id});
    assert!(output(&mut s, &mut e).contains(&told));
}

#[test]
fn an_own_article_is_relayed_only_once_a_relay_served_it() {
    let sent = signed(
        &generate_secret_key(),
        1_700_000_000,
        30023,
        "x",
        json!([["d", "a"]]),
    );
    let mut e = Engine::new();
    e.store.insert(sent.clone(), None);
    let me = &sent.pubkey;
    let mut s = Session::default();
    let query = json!({"source":"profile","pubkey":me,"show":"articles","account":me});
    accept(
        &mut s,
        &mut e,
        json!({"t":"open","sub":"s","query":query}),
        0,
    );
    let window = json!({"t":"window","sub":"s","anchor":"top","before":0,"after":20});
    accept(&mut s, &mut e, window, 0);
    let first = serde_json::to_string(&output(&mut s, &mut e)).expect("json");
    assert!(first.contains("naddr1") && !first.contains("relayed"));
    // The open view hears of it although the event itself is not new.
    e.enqueue("wss://local.test/".into(), sent);
    e.tick(1000);
    let next = serde_json::to_string(&output(&mut s, &mut e)).expect("json");
    assert!(next.contains("\"relayed\":true"), "{next}");
}

#[test]
fn preview_lines_are_one_based_and_only_top_level() {
    let markdown = "\nfirst\nsecond\n\nTitle\n=====\n\n> quote\n> more\n\n- item\n  - nested\n\n```rust\ncode\n```\n\n| A | B |\n| --- | --- |\n| x | y |\n\n---\n";
    let out = Session::article_preview("test".into(), markdown, &Engine::new());
    let value = serde_json::to_value(out).expect("preview json");
    let blocks = value["blocks"].as_array().expect("blocks");
    let lines: Vec<_> = blocks
        .iter()
        .map(|block| block["line"].as_u64().expect("top-level block line"))
        .collect();
    assert_eq!(lines, [2, 5, 8, 11, 14, 18, 22]);
    assert!(blocks[2]["blocks"][0].get("line").is_none());
    assert!(blocks[3]["items"][0][0].get("line").is_none());
}
