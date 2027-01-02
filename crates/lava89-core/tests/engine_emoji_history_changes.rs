#![allow(clippy::expect_used)]
use lava89_core::engine::Engine;
use lava89_protocol::{EventTemplate, finalize_event, generate_secret_key};
#[test]
fn a_deleted_reaction_and_a_renamed_set_leave_the_cached_choices() {
    let (owner, author) = (generate_secret_key(), generate_secret_key());
    let signed = |key, at, kind, content: &str, tags| {
        let template = EventTemplate {
            pubkey: None,
            created_at: at,
            kind,
            content: content.into(),
            tags,
        };
        finalize_event(&template, key).expect("signed")
    };
    let tag = |code: &str, url: &str| vec!["emoji".into(), code.into(), url.into()];
    let url = "https://img.test/cat.png";
    let set = |at, title: &str| {
        let title = vec!["title".into(), title.into()];
        let tags = vec![vec!["d".into(), "cats".into()], title, tag("cat", url)];
        signed(&author, at, 30030, "", tags)
    };
    let first = set(1, "Cats");
    let mut custom = tag("cat", url);
    custom.push(format!("30030:{}:cats", first.pubkey));
    let kept = signed(&owner, 10, 7, ":cat:", vec![custom]);
    let removed = signed(&owner, 11, 7, "🔥", vec![]);
    let mut engine = Engine::new();
    for event in [&first, &kept, &removed] {
        engine.store.insert(event.clone(), None);
    }
    let account = kept.pubkey;
    engine.ask_emoji_history(1, "warm".into(), &account, 100_000);
    engine.tick(108_001);
    let warm = engine.drain_emoji_history().pop().expect("settled");
    assert_eq!(warm.picks[0].emoji, "🔥");

    let relay = "wss://history.test/";
    let deletion = signed(&owner, 20, 5, "", vec![vec!["e".into(), removed.id]]);
    engine.enqueue(relay.into(), deletion);
    engine.tick(108_100);
    let answer = engine.ask_emoji_history(1, "deleted".into(), &account, 108_200);
    assert!(!answer.pending, "no new relay read");
    assert_eq!(answer.picks.len(), 1);
    assert_eq!(answer.picks[0].set.as_deref(), Some("Cats"));

    engine.enqueue(relay.into(), set(30, "Best cats"));
    engine.tick(108_300);
    let answer = engine.ask_emoji_history(1, "renamed".into(), &account, 108_400);
    assert_eq!(answer.picks[0].set.as_deref(), Some("Best cats"));
}

#[test]
fn a_reaction_target_needs_the_same_picture_to_identify_a_set() {
    let author = generate_secret_key();
    let event = |kind, tags| {
        finalize_event(
            &EventTemplate {
                pubkey: None,
                created_at: 10,
                kind,
                tags,
                content: ":dog:".into(),
            },
            &author,
        )
        .expect("event")
    };
    let emoji = vec![
        "emoji".into(),
        "dog".into(),
        "https://img.test/dog.png".into(),
    ];
    let set = event(30030, vec![vec!["d".into(), "pets".into()], emoji.clone()]);
    let address = format!("30030:{}:pets", set.pubkey);
    let reaction = event(7, vec![emoji, vec!["a".into(), address.clone()]]);
    let account = set.pubkey.clone();
    let mut e = Engine::new();
    e.store.insert(reaction, None);
    assert_eq!(
        e.ask_emoji_history(1, "first".into(), &account, 100_000)
            .picks[0]
            .address,
        None
    );
    e.store.insert(set, None);
    assert_eq!(
        e.ask_emoji_history(1, "again".into(), &account, 100_001)
            .picks[0]
            .address
            .as_ref(),
        Some(&address)
    );
}
