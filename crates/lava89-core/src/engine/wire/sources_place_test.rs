#![allow(clippy::expect_used)]

use crate::engine::wire::{Query, Session, timeline_projected};
use crate::engine::{Engine, protocol as p};
use lava89_protocol::{EventTemplate, NostrEvent, finalize_event, generate_secret_key};

fn signed(
    key: &lava89_protocol::SecretKeyBytes,
    created_at: u64,
    kind: u64,
    tags: Vec<Vec<String>>,
) -> NostrEvent {
    let template = EventTemplate {
        pubkey: None,
        created_at,
        kind,
        content: "note".into(),
        tags,
    };
    finalize_event(&template, key).expect("fixture")
}

/// A history bound newer than a reposted note must not drop or move the row its repost placed.
#[test]
fn a_bounded_list_keeps_an_old_reposted_note_at_its_repost() {
    let (author, other, elder) = (
        generate_secret_key(),
        generate_secret_key(),
        generate_secret_key(),
    );
    // The original is by someone the reader does not follow, as in the owner's feeds.
    let old = signed(&elder, 1_500_000_000, 1, vec![]);
    let newest = signed(&author, 1_700_000_000, 1, vec![]);
    let repost = signed(
        &author,
        1_699_500_000,
        6,
        vec![vec!["e".into(), old.id.clone()]],
    );
    let last = signed(&author, 1_699_000_000, 1, vec![]);
    let follows = signed(
        &other,
        1_760_000_000,
        3,
        vec![vec!["p".into(), newest.pubkey.clone()]],
    );
    let mut engine = Engine::new();
    for event in [&old, &newest, &repost, &last, &follows] {
        engine.store.insert(event.clone(), None);
    }
    let news = Query {
        source: "home".into(),
        account: Some(follows.pubkey.clone()),
        notifications: Some(true),
        ..Default::default()
    };
    let profile = Query {
        source: "profile".into(),
        pubkey: Some(newest.pubkey.clone()),
        ..Default::default()
    };
    let home = Query {
        source: "home".into(),
        account: Some(follows.pubkey.clone()),
        ..Default::default()
    };
    for query in [home, news, profile] {
        let converted = query.convert().expect("query");
        engine.input(
            p::Input::Open {
                sub: "s".into(),
                query: converted.clone(),
            },
            0,
        );
        engine.views.get_mut("s").expect("view").history_horizon = Some(1_600_000_000);
        let mut session = Session::default();
        session.queries.insert("s".into(), query);
        let rows = timeline_projected::subscription_rows(
            &session,
            "s",
            &engine,
            &converted,
            Some(1_600_000_000),
        );
        let expected = [
            (newest.id.clone(), 1_700_000_000_000),
            (old.id.clone(), 1_699_500_000_000),
            (last.id.clone(), 1_699_000_000_000),
        ];
        assert_eq!(rows, expected, "{:?}", converted.source);
        // The window the list draws from keeps the same rows.
        let view = engine.views.get("s").expect("view");
        let window: Vec<_> =
            crate::engine::time_window::events(&engine.store, view, &engine.private_lists)
                .into_iter()
                .map(|event| event.id.clone())
                .collect();
        assert!(window.contains(&old.id), "{:?}", converted.source);
    }
}

/// A post being sent is one row that names the page's draft, from its signature until a relay accepts it, so the
/// page never shows the draft beside it while the id waits for the durable checkpoint.
#[test]
fn a_signed_note_row_names_its_draft_until_a_relay_accepts_it() {
    let author = generate_secret_key();
    let note = signed(&author, 1_700_000_000, 1, vec![]);
    let bare = signed(&author, 1_700_000_001, 1, vec![]);
    let key = "f357a321-11f1-4f81-8ba1-ed44295a04b3";
    let mut engine = Engine::new();
    engine.network.note_outbox.enabled = true;
    for (event, draft) in [(&note, Some(key.to_string())), (&bare, None)] {
        engine.store.insert(event.clone(), None);
        engine.network.note_outbox.stage(event, draft, &[], 1);
        engine.network.stage_publication(
            "post".into(),
            event.clone(),
            vec![],
            1,
            event.pubkey.clone(),
        );
    }
    let author = note.pubkey.clone();
    let rows = |engine: &mut Engine, query: serde_json::Value| -> Vec<serde_json::Value> {
        let mut session = Session::default();
        let open = serde_json::json!({"t":"open","sub":"s","query":query});
        let inputs = session
            .input(serde_json::from_value(open).expect("open"), engine)
            .map_err(|(_, e)| e)
            .expect("input");
        for input in inputs {
            engine.input(input, 2);
        }
        let output: Vec<_> = engine
            .drain()
            .into_iter()
            .flat_map(|out| session.output(out, engine))
            .collect();
        let rows = output.into_iter().find_map(|out| match out {
            crate::engine::wire::Output::Rows { sub, rows, .. } if sub == "s" => Some(rows),
            _ => None,
        });
        rows.expect("rows")
    };
    let row = |rows: &[serde_json::Value], id: &str| {
        rows.iter()
            .find(|row| row["id"] == id)
            .cloned()
            .expect("row")
    };
    let queries = [
        serde_json::json!({"source":"home","account":author}),
        serde_json::json!({"source":"profile","pubkey":author}),
    ];
    for query in &queries {
        let before = rows(&mut engine, query.clone());
        assert_eq!(row(&before, &note.id)["pending"], true, "{query}");
        assert_eq!(row(&before, &note.id)["noteKey"], key, "{query}");
        assert!(row(&before, &bare.id).get("noteKey").is_none(), "{query}");
    }
    let accepted = [p::Delivery {
        relay: "wss://relay.example".into(),
        state: "accepted".into(),
        message: None,
    }];
    engine.network.note_outbox.accepted(&note.id, &accepted, 2);
    engine.network.cancel_publication(&note.id);
    for query in &queries {
        let after = row(&rows(&mut engine, query.clone()), &note.id);
        assert!(after.get("pending").is_none(), "{query}");
        assert!(after.get("noteKey").is_none(), "{query}");
    }
}
