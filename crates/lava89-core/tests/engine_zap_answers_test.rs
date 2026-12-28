//! Where the answers to a zap are read: its own thread asks relays for them, and a muted conversation keeps them quiet.
#![allow(clippy::expect_used, clippy::panic, clippy::unwrap_used)]
#[path = "engine_zaps/common/mod.rs"]
mod common;
mod engine_review_support;
use common::*;
use engine_review_support::{RELAY, accept, frames, output};
use lava89_core::engine::{
    Engine, protocol as p,
    wire::Session,
    zaps::{Receipts, Target},
};
use lava89_protocol::{NostrEvent, matches_filter, parse_filter_value};
use serde_json::json;

/// Key 1 zaps the profile of key 2, or the event of theirs that `named` tags. Key 4 is the wallet server.
fn zapped(held: &[NostrEvent], named: Option<&[&str]>) -> (Engine, NostrEvent) {
    let (mut store, providers, _) = setup();
    for event in held {
        store.insert(event.clone(), None);
    }
    let pubkey = key(2).public_key();
    let mut request = prepared(&store, &providers, &Target::Profile { pubkey }, 100);
    request.event.tags.extend(named.map(tag));
    let raw = receipt(&request, 110);
    store.insert(raw.clone(), None);
    let mut receipts = Receipts::default();
    receipts
        .sync(&store, &providers, std::slice::from_ref(&raw.id), 120)
        .unwrap();
    while receipts.pending() > 0 {
        receipts.advance(&store, &providers, 120, 4);
    }
    let mut engine = Engine::new();
    engine.store = store;
    engine.zaps.providers = providers;
    engine.zaps.receipts = receipts;
    engine.network.now = 120_000;
    (engine, raw)
}

/// Key `who` answers `id` as the reply field does; the signed answer is held as if a relay had sent it.
fn answer(engine: &mut Engine, who: u8, id: &str, at: u64) -> NostrEvent {
    let what = json!({"k":"note","draft":{"text":"thanks","replyTo":id}});
    let action = json!({"a":"publish","as":key(who).public_key(),"what":what});
    let act = json!({"t":"act","req":format!("{who}"),"action":action});
    accept(&mut Session::default(), engine, act, 120_000);
    let sign = engine.drain().into_iter().find_map(|o| match o {
        p::Output::Sign { event, .. } => Some(event),
        _ => None,
    });
    let e = sign.unwrap();
    let signed = event(who, e.kind as u16, e.tags, &e.content, at);
    engine.store.insert(signed.clone(), None);
    signed
}

/// Whether opening `thread` as key 3, who holds no answer yet, asks a relay for `wanted`.
fn asks_for(engine: &mut Engine, thread: &str, wanted: &NostrEvent) -> bool {
    let relays = vec![RELAY.into()];
    engine.input(p::Input::Configure { relays }, 120_000);
    let query = json!({"source":"thread","id":thread,"account":key(3).public_key()});
    let open = json!({"t":"open","sub":"t","query":query});
    accept(&mut Session::default(), engine, open, 120_000);
    engine.network.connected(RELAY, 120_001);
    for step in 1..=20 {
        let at = 120_000 + step * 500;
        engine.tick(at);
        for frame in frames(engine).iter().filter(|f| f[0] == "REQ") {
            let mut filters = frame.as_array().unwrap().iter().skip(2);
            if filters.any(|f| parse_filter_value(f).is_some_and(|f| matches_filter(wanted, &f))) {
                return true;
            }
            let end = json!(["EOSE", frame[1]]).to_string();
            engine.network.message(RELAY, &end, at);
        }
    }
    false
}

#[test]
fn a_zaps_thread_asks_the_relays_for_its_answers() {
    let note = event(2, 1, vec![], "note", 5);
    let article = event(2, 30023, vec![tag(&["d", "a"])], "article", 5);
    let address = format!("30023:{}:a", article.pubkey);
    let scope = [
        ["A", &address],
        ["K", "30023"],
        ["a", &address],
        ["k", "30023"],
    ];
    let comment = event(2, 1111, scope.map(|t| tag(&t)).into(), "comment", 6);
    let held = [note.clone(), article, comment.clone()];
    for named in [
        None,
        Some(["e", &note.id]),
        Some(["a", &address]),
        Some(["e", &comment.id]),
    ] {
        let named = named.as_ref().map(|tag| tag.as_slice());
        let (mut author, receipt) = zapped(&held, named);
        let first = answer(&mut author, 2, &receipt.id, 130);
        let second = answer(&mut author, 1, &first.id, 131);
        // The second answer names the first, so it is asked for once the first is here.
        for (wanted, here) in [(&first, None), (&second, Some(&first))] {
            let (mut reader, _) = zapped(&held, named);
            if let Some(event) = here {
                reader.store.insert(event.clone(), None);
            }
            assert!(
                asks_for(&mut reader, &receipt.id, wanted),
                "zapped: {named:?}, {:?}",
                wanted.tags
            );
        }
    }
}

/// Other clients answer a zap with a NIP-22 comment in the zapped note's scope, as lava89 did until Post 434153.
#[test]
fn a_zaps_thread_asks_for_comments_too() {
    let note = event(2, 1, vec![], "note", 5);
    let named: &[&str] = &["e", &note.id];
    let (mut reader, receipt) = zapped(std::slice::from_ref(&note), Some(named));
    let scope = [
        ["E", &note.id],
        ["K", "1"],
        ["e", &receipt.id],
        ["k", "9735"],
    ];
    let wanted = event(2, 1111, scope.map(|t| tag(&t)).into(), "thanks", 130);
    assert!(asks_for(&mut reader, &receipt.id, &wanted));
}

/// A zapped reply is named beside its conversation's root, so its own thread finds and lists the answer.
#[test]
fn an_answer_is_found_under_a_zapped_reply() {
    let top = event(3, 1, vec![], "top", 4);
    let note = event(2, 1, vec![tag(&["e", &top.id, "", "root"])], "note", 5);
    let held = [top.clone(), note.clone()];
    let named: &[&str] = &["e", &note.id];
    let (mut author, receipt) = zapped(&held, Some(named));
    let wanted = answer(&mut author, 2, &receipt.id, 130);
    let ids: Vec<_> = wanted.tags.iter().filter(|t| t[0] == "e").collect();
    let ids: Vec<_> = ids.iter().map(|t| t[1].as_str()).collect();
    assert_eq!(ids, [&top.id, &note.id, &receipt.id]);
    assert!(asks_for(
        &mut zapped(&held, Some(named)).0,
        &note.id,
        &wanted
    ));
    // The zap between the two is no row in either thread, so the answer stands under what was zapped.
    let next = answer(&mut author, 1, &wanted.id, 131);
    for (thread, place) in [(&note, 1), (&top, 2)] {
        let mut session = Session::default();
        let query = json!({"source":"thread","id":thread.id,"account":key(2).public_key()});
        let open = json!({"t":"open","sub":"t","query":query});
        accept(&mut session, &mut author, open, 120_000);
        let sent = output(&mut session, &mut author);
        let shown = sent.iter().rfind(|m| m["t"] == "rows").unwrap();
        for (answer, depth) in [(&wanted, place), (&next, place + 1)] {
            let mut rows = shown["rows"].as_array().unwrap().iter();
            let row = rows.find(|r| r["key"] == answer.id.as_str()).unwrap();
            assert_eq!(row["thread"]["depth"], depth, "{:?}", answer.tags);
        }
    }
}

/// A comment on an article names the article by its address alone, and so does every answer under it.
#[test]
fn a_comments_thread_asks_for_answers_in_an_articles_scope() {
    let address = format!("30023:{}:a", key(2).public_key());
    let scope = [
        ["A", &address],
        ["K", "30023"],
        ["a", &address],
        ["k", "30023"],
    ];
    let comment = event(2, 1111, scope.map(|t| tag(&t)).into(), "comment", 6);
    let held = [comment.clone()];
    let wanted = answer(&mut zapped(&held, None).0, 1, &comment.id, 130);
    assert!(asks_for(&mut zapped(&held, None).0, &comment.id, &wanted));
}

/// The replies in key 2's Notifications.
fn replies(engine: &mut Engine) -> usize {
    let mut session = Session::default();
    let query = json!({"source":"notifications","account":key(2).public_key()});
    let open = json!({"t":"open","sub":"n","query":query});
    accept(&mut session, engine, open, 120_000);
    let sent = output(&mut session, engine);
    let shown = sent.iter().rfind(|m| m["t"] == "rows").unwrap();
    let rows = shown["rows"].as_array().unwrap();
    rows.iter().filter(|r| r["type"] == "reply").count()
}

#[test]
fn an_answer_in_a_muted_conversation_is_not_news() {
    let note = event(2, 1, vec![], "note", 5);
    let (mut engine, receipt) = zapped(std::slice::from_ref(&note), Some(&["e", &note.id]));
    let mine = answer(&mut engine, 2, &receipt.id, 130);
    answer(&mut engine, 1, &mine.id, 131);
    assert_eq!(replies(&mut engine), 1);
    // Mute thread on the zapped note, as its "..." menu writes it.
    let mutes = event(2, 10000, vec![tag(&["e", &note.id])], "", 140);
    engine.store.insert(mutes, None);
    assert_eq!(replies(&mut engine), 0);
}
