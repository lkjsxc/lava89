#![allow(clippy::expect_used)]
#[path = "engine_emoji_own/support.rs"]
mod support;
use lava89_core::engine::{Engine, wire::Session};
use serde_json::{Value, json};
use support::*;

fn view(engine: &mut Engine, query: Value) -> Vec<Value> {
    let mut session = Session::default();
    let input = serde_json::from_value(json!({"t":"open","sub":"catalog","query":query,"window":{"anchor":"top","before":0,"after":800}})).expect("open");
    for input in session.input(input, engine).expect("query") {
        engine.input(input, NOW);
    }
    let input = serde_json::from_value(
        json!({"t":"window","sub":"catalog","anchor":"top","before":0,"after":800}),
    )
    .expect("window");
    for input in session.input(input, engine).expect("window query") {
        engine.input(input, NOW + 1);
    }
    engine
        .drain()
        .into_iter()
        .flat_map(|out| session.output(out, engine))
        .map(|out| serde_json::to_value(out).expect("wire output"))
        .filter(|out| out["t"] == "rows")
        .last()
        .expect("rows")["rows"]
        .as_array()
        .expect("array")
        .clone()
}
fn pack(seed: u8, at: u64, d: &str, title: &str) -> lava89_protocol::NostrEvent {
    event(
        seed,
        30030,
        at,
        "",
        vec![
            vec!["d".into(), d.into()],
            vec!["title".into(), title.into()],
            emoji("cat"),
        ],
    )
}

#[test]
fn scoped_catalog_is_authoritative_to_each_query() {
    let mut engine = Engine::new();
    let own = pack(1, 1, "own", "Own");
    let followed = pack(2, 2, "one", "Followed");
    let another = pack(2, 3, "two", "Second");
    let stranger = pack(3, 4, "stranger", "Stranger");
    let account = own.pubkey.clone();
    let author = followed.pubkey.clone();
    let contact = event(1, 3, 10, "", vec![vec!["p".into(), author.clone()]]);
    for event in [own, followed, another, stranger, contact] {
        engine.store.insert(event, None);
    }
    let following = view(
        &mut engine,
        json!({"source":"emoji-sets","account":account,"scope":{"type":"following"}}),
    );
    assert_eq!(following.len(), 2);
    assert!(following.iter().all(|r| r["author"]["pubkey"] == author));
    assert_eq!(following[0]["identifier"], "two");
    let mine = view(
        &mut engine,
        json!({"source":"emoji-sets","account":account,"scope":{"type":"mine"}}),
    );
    assert_eq!(mine.len(), 1);
    assert_eq!(mine[0]["identifier"], "own");
    assert_eq!(mine[0]["saved"], false);
    let by = view(
        &mut engine,
        json!({"source":"emoji-sets","scope":{"type":"author","pubkey":author}}),
    );
    assert_eq!(by.len(), 2);
    for scope in ["mine", "following"] {
        let empty = view(
            &mut engine,
            json!({"source":"emoji-sets","scope":{"type":scope}}),
        );
        assert!(empty.is_empty());
    }
}

#[test]
fn authoring_validates_tags_replaces_and_deletes_the_coordinate() {
    use lava89_core::engine::protocol::{self, Output};
    let mut engine = Engine::new();
    let account = pack(1, 1, "seed", "Seed").pubkey;
    let request = |engine: &mut Engine, req: &str, change: Value, now| {
        engine.input(
            protocol::Input::Action {
                req: req.into(),
                account: account.clone(),
                action: serde_json::from_value(json!({"type":"emojiSet","change":change}))
                    .expect("mutation"),
            },
            now,
        );
        engine.drain()
    };
    let draft = json!({"identifier":"home","title":"Home","image":"https://images.test/cover.png",
        "description":"Example","emojis":[{"code":"cat","url":"https://images.test/cat.png"}]});
    let save = |draft: Value| json!({"type":"save","draft":draft});
    let signed_draft = |out: Vec<Output>| {
        out.into_iter()
            .find_map(|o| match o {
                Output::Sign { event, .. } => Some(event),
                _ => None,
            })
            .expect("sign")
    };
    let unsigned = signed_draft(request(&mut engine, "create", save(draft.clone()), NOW));
    assert_eq!(unsigned.kind, 30030);
    assert!(
        unsigned
            .tags
            .contains(&vec!["description".into(), "Example".into()])
    );
    assert!(unsigned.tags.contains(&emoji("cat")));
    let created = finish(&mut engine, "create", unsigned, NOW + 1);
    engine.drain();
    let address = format!("30030:{account}:home");
    let mut changed = draft.clone();
    changed["title"] = json!("Edited");
    let unsigned = signed_draft(request(&mut engine, "edit", save(changed), NOW + 2));
    assert!(unsigned.created_at > created.created_at);
    let edited = finish(&mut engine, "edit", unsigned, NOW + 3);
    engine.drain();
    let rows = view(
        &mut engine,
        json!({"source":"emoji-sets","account":account,"ref":address}),
    );
    assert_eq!(rows[0]["title"], "Edited");
    let unsigned = signed_draft(request(
        &mut engine,
        "delete",
        json!({"type":"delete","reference":address}),
        NOW + 4,
    ));
    assert_eq!(unsigned.kind, 5);
    assert!(unsigned.created_at >= edited.created_at);
    assert!(unsigned.tags.contains(&vec!["a".into(), address.clone()]));
    finish(&mut engine, "delete", unsigned, NOW + 5);
    engine.drain();
    assert!(view(&mut engine, json!({"source":"emoji-sets","ref":address})).is_empty());
    let mut invalid = draft.clone();
    invalid["emojis"][0]["code"] = json!("not valid");
    assert!(
        request(&mut engine, "invalid", save(invalid), NOW + 6)
            .iter()
            .any(|o| matches!(o, Output::Error { .. }))
    );
    let mut duplicate = draft.clone();
    duplicate["emojis"] = json!([draft["emojis"][0], draft["emojis"][0]]);
    assert!(
        request(&mut engine, "duplicate", save(duplicate), NOW + 7)
            .iter()
            .any(|o| matches!(o, Output::Error { .. }))
    );
    let mut large = draft.clone();
    large["emojis"] = json!(vec![draft["emojis"][0].clone(); 401]);
    assert!(
        request(&mut engine, "large", save(large), NOW + 8)
            .iter()
            .any(|o| matches!(o, Output::Error { .. }))
    );
    let mut auto = draft;
    auto.as_object_mut().expect("draft").remove("identifier");
    let unsigned = signed_draft(request(&mut engine, "auto", save(auto), NOW + 9));
    assert!(
        unsigned
            .tags
            .iter()
            .any(|t| t[0] == "d" && t[1].starts_with("home-"))
    );
}
