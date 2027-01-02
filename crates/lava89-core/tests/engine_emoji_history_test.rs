#![allow(clippy::expect_used)]
use lava89_core::engine::Engine;
use lava89_protocol::NostrEvent;

fn retained(account: &str, at: u64, text: &str, tags: Vec<Vec<String>>) -> NostrEvent {
    // Store insertion is the verified-store boundary; network cases below use real signatures.
    NostrEvent {
        id: format!("{at:064x}"),
        pubkey: account.into(),
        created_at: at,
        kind: 7,
        content: text.into(),
        tags,
        sig: "0".repeat(128),
    }
}
fn tag(code: &str, url: &str) -> Vec<String> {
    vec!["emoji".into(), code.into(), url.into()]
}

#[test]
fn retained_history_skips_votes_text_and_other_people_preserves_emoji_sequences() {
    let mut engine = Engine::new();
    let account = "a".repeat(64);
    let content = [
        "+",
        "-",
        "",
        "hello",
        "nice 😀",
        "1",
        ":missing:",
        "1️⃣",
        "🇯🇵",
        "👩‍💻",
        "❤️",
        "👍🏽",
    ];
    for (i, text) in content.iter().enumerate() {
        engine
            .store
            .insert(retained(&account, i as u64 + 1, text, vec![]), None);
    }
    engine
        .store
        .insert(retained(&"b".repeat(64), 20, "🔥", vec![]), None);
    let answer = engine.ask_emoji_history(1, "read".into(), &account, 100_000);
    assert!(answer.pending);
    assert_eq!(answer.picks.len(), 5);
    assert_eq!(answer.picks[0].emoji, "👍🏽");
    assert!(answer.picks.iter().all(|pick| pick.url.is_none()));
    assert!(!answer.picks.iter().any(|pick| pick.emoji == "🔥"));
}

#[test]
fn custom_history_keeps_exact_url_source_and_set_provenance() {
    let mut engine = Engine::new();
    let account = "a".repeat(64);
    let address = format!("30030:{}:animals", "b".repeat(64));
    let mut set_tag = tag("cat", "https://img.test/red.png");
    set_tag.push(address.clone());
    engine
        .store
        .insert(retained(&account, 10, ":cat:", vec![set_tag]), None);
    engine.store.insert(
        retained(
            &account,
            11,
            ":cat:",
            vec![
                tag("cat", "https://img.test/blue.png"),
                vec!["a".into(), address.clone()],
            ],
        ),
        None,
    );
    engine.store.insert(
        retained(
            &account,
            12,
            ":cat:",
            vec![tag("cat", "https://img.test/red.png")],
        ),
        None,
    );
    let answer = engine.ask_emoji_history(1, "read".into(), &account, 100_000);
    assert_eq!(answer.picks.len(), 3);
    let red = answer
        .picks
        .iter()
        .filter(|pick| pick.url.as_deref() == Some("https://img.test/red.png"))
        .collect::<Vec<_>>();
    assert_eq!(red.len(), 2);
    assert!(
        red.iter()
            .any(|pick| pick.source.as_deref() == Some(address.as_str()))
    );
    assert!(
        red.iter()
            .any(|pick| pick.source.as_deref() == Some(format!("10030:{account}:").as_str()))
    );
    let blue = answer
        .picks
        .iter()
        .find(|pick| pick.url.as_deref() == Some("https://img.test/blue.png"))
        .expect("blue");
    assert!(
        blue.address.is_none(),
        "the reaction target is not evidence of membership"
    );
    assert_eq!(blue.source, Some(format!("10030:{account}:")));
}

#[test]
fn newest_500_events_bound_includes_votes_and_deduplicates_retained_ids() {
    let mut engine = Engine::new();
    let account = "a".repeat(64);
    engine
        .store
        .insert(retained(&account, 1, "🔥", vec![]), None);
    for at in 2..=501 {
        let event = retained(&account, at, if at == 500 { "+" } else { "❤️" }, vec![]);
        engine.store.insert(event.clone(), None);
        engine.store.insert(event, None);
    }
    let answer = engine.ask_emoji_history(1, "read".into(), &account, 1_000_000);
    assert_eq!(answer.picks.len(), 1);
    assert_eq!(answer.picks[0].emoji, "❤️");
    assert_eq!(answer.picks[0].n, 499);
    assert_eq!(answer.picks[0].at, 501_000);
}

#[test]
fn history_keeps_only_48_choices_latest_before_decayed_count() {
    let mut engine = Engine::new();
    let account = "a".repeat(64);
    for at in 1..=60 {
        let code = format!("c{at}");
        engine.store.insert(
            retained(
                &account,
                at,
                &format!(":{code}:"),
                vec![tag(&code, "https://img.test/p.png")],
            ),
            None,
        );
    }
    let answer = engine.ask_emoji_history(1, "read".into(), &account, 100_000);
    assert_eq!(answer.picks.len(), 48);
    assert_eq!(answer.picks[0].emoji, ":c60:");
    engine.close_emoji_history(1, None, 100_001);
    engine.store.insert(
        retained(
            &account,
            61,
            ":c1:",
            vec![tag("c1", "https://img.test/p.png")],
        ),
        None,
    );
    engine
        .store
        .insert(retained(&account, 62, "❤️", vec![]), None);
    let answer = engine.ask_emoji_history(1, "again".into(), &account, 100_002);
    assert_eq!(answer.picks[0].emoji, "❤️");
    assert_eq!(answer.picks[1].emoji, ":c1:");
}

#[test]
fn latest_wins_then_old_counts_decay_and_future_events_do_not_enter() {
    let mut engine = Engine::new();
    let account = "a".repeat(64);
    for at in 1..=10 {
        engine
            .store
            .insert(retained(&account, at, "❤️", vec![]), None);
    }
    engine
        .store
        .insert(retained(&account, 6_000_000, "🐈", vec![]), None);
    engine
        .store
        .insert(retained(&account, 6_000_001, "🔥", vec![]), None);
    engine
        .store
        .insert(retained(&account, 6_000_003, "😃", vec![]), None);
    let answer = engine.ask_emoji_history(1, "read".into(), &account, 6_000_002_000);
    assert_eq!(
        answer
            .picks
            .iter()
            .map(|pick| pick.emoji.as_str())
            .collect::<Vec<_>>(),
        vec!["🔥", "🐈", "❤️"]
    );
    assert_eq!(answer.picks[2].n, 10);
}
