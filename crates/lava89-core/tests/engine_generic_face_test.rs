#![allow(clippy::expect_used)]
mod engine_review_support;
use engine_review_support::{accept, output};
use lava89_core::engine::{Engine, wire};
use lava89_protocol::{
    EventTemplate, NostrEntity, decode_nip19, finalize_event, generate_secret_key,
};
use serde_json::{Value, json};

fn signed(
    key: &lava89_protocol::SecretKeyBytes,
    at: u64,
    kind: u64,
    text: &str,
    tags: Vec<Vec<String>>,
) -> lava89_protocol::NostrEvent {
    finalize_event(
        &EventTemplate {
            pubkey: None,
            created_at: at,
            kind,
            content: text.into(),
            tags,
        },
        key,
    )
    .expect("signed fixture")
}
fn rows(engine: &mut Engine, source: &str, target: &str, show: Option<&str>) -> Vec<Value> {
    let mut session = wire::Session::default();
    let q = if source == "profile" {
        json!({"source":source,"pubkey":target,"show":show})
    } else {
        json!({"source":source,"id":target})
    };
    accept(
        &mut session,
        engine,
        json!({"t":"open","sub":"generic","query":q}),
        0,
    );
    output(&mut session, engine)
        .into_iter()
        .rev()
        .find(|v| v["t"] == "rows" && v["sub"] == "generic")
        .expect("rows frame")["rows"]
        .as_array()
        .expect("rows array")
        .clone()
}
#[test]
fn generic_face_is_classified_and_bounded_without_reordering_tags() {
    let key = generate_secret_key();
    let tags = (0..65)
        .map(|i| vec!["t".into(), format!("topic{i}")])
        .collect::<Vec<_>>();
    let mut alt = vec![vec!["alt".into(), "Public session".into()]];
    alt.extend(tags);
    let cases = [
        ("Hello from the session", "text"),
        (r#"{"server":"relay","count":4}"#, "data"),
        (&"z".repeat(160), "data"),
        ("", "empty"),
    ];
    for (i, (content, form)) in cases.iter().enumerate() {
        let event = signed(&key, 100 + i as u64, 30311, content, alt.clone());
        let mut engine = Engine::new();
        let relay = "wss://relay.example/";
        engine.store.insert(event.clone(), Some(relay));
        let found = rows(&mut engine, "thread", &event.id, None);
        let row = found.iter().find(|v| v["id"] == event.id).expect("focus");
        assert_eq!(row["face"]["type"], "generic");
        assert_eq!(row["face"]["alt"], "Public session");
        assert_eq!(row["face"]["form"], *form);
        assert_eq!(
            row["face"]["tags"].as_array().expect("fixture value").len(),
            64
        );
        assert_eq!(row["face"]["moreTags"], 2);
        assert_eq!(row["face"]["tags"][0]["name"], "alt");
        assert_eq!(row["face"]["tags"][1]["ref"]["tag"], "topic0");
        assert!(
            row["copyLink"]
                .as_str()
                .expect("fixture value")
                .starts_with("/a/naddr")
        );
        let encoded = row["copyLink"]
            .as_str()
            .expect("fixture value")
            .trim_start_matches("/a/");
        assert!(
            matches!(decode_nip19(encoded), Some(NostrEntity::Naddr(p)) if p.kind == 30311 && p.pubkey == event.pubkey)
        );
        let shared = row["shareEvent"].as_str().expect("shared event");
        assert!(matches!(decode_nip19(shared), Some(NostrEntity::Nevent(p))
            if p.id == event.id && p.kind == Some(30311) && p.author == Some(event.pubkey.clone())
                && p.relays.as_deref() == Some(&[relay.to_owned()])));
    }
}
#[test]
fn profile_all_retains_authored_act_identity_and_sorts_by_event_time() {
    let key = generate_secret_key();
    let note = signed(&key, 100, 1, "post", vec![]);
    let article = signed(
        &key,
        101,
        30023,
        "article",
        vec![vec!["d".into(), "article".into()]],
    );
    let list = signed(
        &key,
        102,
        30030,
        "emoji",
        vec![vec!["d".into(), "pack".into()]],
    );
    let other = signed(
        &key,
        103,
        30311,
        "meeting",
        vec![vec!["d".into(), "call".into()]],
    );
    let repost = signed(&key, 104, 6, "", vec![vec!["e".into(), note.id.clone()]]);
    let private = signed(&key, 105, 14, "secret", vec![]);
    let ephemeral = signed(&key, 106, 22000, "short", vec![]);
    let mut engine = Engine::new();
    for event in [
        &note, &article, &list, &other, &repost, &private, &ephemeral,
    ] {
        engine.store.insert(event.clone(), None);
    }
    let cases = [
        ("articles", vec![article.id.clone()]),
        ("lists", vec![list.id.clone()]),
        (
            "all",
            vec![
                repost.id.clone(),
                other.id.clone(),
                list.id.clone(),
                article.id.clone(),
                note.id.clone(),
            ],
        ),
    ];
    for (show, expected) in cases {
        let actual = rows(&mut engine, "profile", &note.pubkey, Some(show))
            .into_iter()
            .filter(|v| v["kind"] == "note")
            .map(|v| v["id"].as_str().expect("fixture value").to_owned())
            .collect::<Vec<_>>();
        assert_eq!(actual, expected, "profile mode {show}");
    }
}

#[test]
fn nip22_comments_attach_to_exact_generic_parent_and_retain_ancestors() {
    let key = generate_secret_key();
    let root = signed(
        &key,
        300,
        30311,
        "Session",
        vec![vec!["d".into(), "talk".into()]],
    );
    let wrong = signed(
        &key,
        301,
        30311,
        "Other session",
        vec![vec!["d".into(), "other".into()]],
    );
    let comment_tags = |parent: &lava89_protocol::NostrEvent| {
        vec![
            vec!["E".into(), root.id.clone()],
            vec!["K".into(), "30311".into()],
            vec!["e".into(), parent.id.clone()],
            vec!["k".into(), parent.kind.to_string()],
            vec!["P".into(), root.pubkey.clone()],
            vec!["p".into(), parent.pubkey.clone()],
        ]
    };
    let first = signed(&key, 302, 1111, "First", comment_tags(&root));
    let nested = signed(&key, 303, 1111, "Second", comment_tags(&first));
    let elsewhere = signed(&key, 304, 1111, "Elsewhere", comment_tags(&wrong));
    let arbitrary = signed(
        &key,
        305,
        30311,
        "Not a reply",
        vec![vec!["e".into(), root.id.clone()]],
    );
    let malformed = signed(
        &key,
        306,
        1111,
        "No K/k",
        vec![
            vec!["E".into(), root.id.clone()],
            vec!["e".into(), root.id.clone()],
        ],
    );
    let mut engine = Engine::new();
    for event in [
        &root, &wrong, &first, &nested, &elsewhere, &arbitrary, &malformed,
    ] {
        engine.store.insert(event.clone(), None);
    }
    let focus = rows(&mut engine, "thread", &root.id, None);
    let ids = focus
        .iter()
        .filter_map(|v| v["id"].as_str())
        .collect::<Vec<_>>();
    assert_eq!(
        ids,
        vec![root.id.as_str(), first.id.as_str(), nested.id.as_str()]
    );
    assert_eq!(focus[1]["thread"]["parent"], root.id);
    assert_eq!(focus[2]["thread"]["parent"], first.id);
    let nested_focus = rows(&mut engine, "thread", &nested.id, None);
    let ids = nested_focus
        .iter()
        .filter_map(|v| v["id"].as_str())
        .collect::<Vec<_>>();
    assert_eq!(
        ids,
        vec![root.id.as_str(), first.id.as_str(), nested.id.as_str()]
    );
}
