//! Answering a zap: who is told, where the answer threads, and that the zapper sees it (owner Post 418302).
#![allow(clippy::panic, clippy::unwrap_used)]
#[path = "engine_zaps/common/mod.rs"]
mod common;
use common::*;
use lava89_core::engine::{
    Engine, protocol as p,
    wire::{Input, Session},
    zaps::{Receipts, Target},
};
use lava89_protocol::{NostrEvent, UnsignedNostrEvent};
use serde_json::{Value, json};

/// Key 1 zaps `target`, a note or the profile of key 2, with words; key 4 is the wallet server that signs receipts.
fn zapped(profile: bool, anonymous: bool) -> (Engine, NostrEvent, Target) {
    let (mut store, providers, note) = setup();
    let target = if profile {
        Target::Profile {
            pubkey: key(2).public_key(),
        }
    } else {
        note
    };
    let mut request = prepared(&store, &providers, &target, 100);
    if anonymous {
        request.event.tags.push(tag(&["anon"]));
    }
    let raw = receipt(&request, 110);
    let id = raw.id.clone();
    store.insert(raw.clone(), None);
    let mut receipts = Receipts::default();
    receipts.sync(&store, &providers, &[id], 120).unwrap();
    while receipts.pending() > 0 {
        receipts.advance(&store, &providers, 120, 4);
    }
    let mut engine = Engine::new();
    engine.store = store;
    engine.zaps.providers = providers;
    engine.zaps.receipts = receipts;
    engine.network.now = 120_000;
    (engine, raw, target)
}

fn publish(engine: &mut Engine, who: u8, what: Value) -> Result<UnsignedNostrEvent, String> {
    let mut session = Session::default();
    let account = key(who).public_key();
    // A request stays open until it is signed, so a second one needs its own name.
    let req = format!("{who}:{what}");
    let action = json!({"t":"act","req":req,"action":{"a":"publish","as":account,"what":what}});
    let command = session
        .input(serde_json::from_value::<Input>(action).unwrap(), engine)
        .map_err(|(_, e)| e.to_owned())?;
    for command in command {
        engine.input(command, 120_000);
    }
    let out = engine.drain();
    out.iter()
        .find_map(|o| match o {
            p::Output::Sign { event, .. } => Some(event.clone()),
            _ => None,
        })
        .ok_or_else(|| format!("{out:?}"))
}

fn reply(engine: &mut Engine, who: u8, id: &str) -> Result<UnsignedNostrEvent, String> {
    publish(
        engine,
        who,
        json!({"k":"note","draft":{"text":"thanks","replyTo":id}}),
    )
}

fn values<'a>(event: &'a UnsignedNostrEvent, name: &str) -> Vec<&'a str> {
    let named = event.tags.iter().filter(|t| t[0] == name);
    named.map(|t| t[1].as_str()).collect()
}

fn signed_by(who: u8, e: &UnsignedNostrEvent, at: u64) -> NostrEvent {
    event(who, e.kind as u16, e.tags.clone(), &e.content, at)
}

fn rows(engine: &Engine, query: Value, source: &str) -> Vec<Value> {
    let mut session = Session::default();
    let open = json!({"t":"open","sub":source,"query":query});
    session
        .input(serde_json::from_value::<Input>(open).unwrap(), engine)
        .unwrap();
    let out = session.output(
        p::Output::Rows {
            sub: source.into(),
            items: vec![],
            at_top: true,
            at_bottom: false,
        },
        engine,
    );
    out.into_iter()
        .map(|m| serde_json::to_value(m).unwrap())
        .flat_map(|m| m["rows"].as_array().cloned().unwrap_or_default())
        .collect()
}

/// The `e` tags as (event, mark).
fn marked(event: &UnsignedNostrEvent) -> Vec<(&str, &str)> {
    let named = event.tags.iter().filter(|t| t[0] == "e");
    named.map(|t| (t[1].as_str(), t[3].as_str())).collect()
}

#[test]
fn a_reply_is_a_note_to_the_zapper_in_the_zapped_notes_conversation() {
    let (mut engine, receipt, target) = zapped(false, false);
    let Target::Event { id: note } = target else {
        panic!("a note was zapped");
    };
    let sent = reply(&mut engine, 2, &receipt.id).unwrap();
    assert_eq!((sent.kind, sent.content.as_str()), (1, "thanks"));
    let line = [(note.as_str(), "root"), (receipt.id.as_str(), "reply")];
    assert_eq!(marked(&sent), line);
    // The zapper, never the wallet server whose key signed the receipt, nor the writer.
    assert_eq!(values(&sent, "p"), [key(1).public_key().as_str()]);
    // Somebody else's answer also tells the author of the zapped note.
    let other = reply(&mut engine, 3, &receipt.id).unwrap();
    assert_eq!(values(&other, "p"), [1, 2].map(|k| key(k).public_key()));

    // The answer to that answer is an ordinary reply in the same conversation.
    let first = signed_by(2, &sent, 130);
    engine.store.insert(first.clone(), None);
    let next = reply(&mut engine, 1, &first.id).unwrap();
    assert_eq!(next.kind, 1);
    assert_eq!(marked(&next), [line[0], (first.id.as_str(), "reply")]);
    assert!(values(&next, "p").contains(&key(2).public_key().as_str()));
}

#[test]
fn a_profile_zap_is_its_own_conversation() {
    let (mut engine, receipt, _) = zapped(true, false);
    // Its thread has no zapped event to show, so the act says who received it.
    let query = json!({"source":"thread","id":receipt.id,"account":key(2).public_key()});
    let focus = &rows(&engine, query, "t")[0];
    assert_eq!(focus["selfAct"]["recipient"]["pubkey"], key(2).public_key());
    let sent = reply(&mut engine, 2, &receipt.id).unwrap();
    assert_eq!(marked(&sent), [(receipt.id.as_str(), "root")]);
    assert_eq!(values(&sent, "p"), [key(1).public_key().as_str()]);
}

#[test]
fn a_reaction_tells_the_zapper_and_names_the_receipt() {
    let (mut engine, receipt, _) = zapped(false, false);
    let what = json!({"k":"reaction","id":receipt.id,"emoji":"+"});
    let sent = publish(&mut engine, 2, what).unwrap();
    assert_eq!(sent.kind, 7);
    assert_eq!(values(&sent, "e"), [receipt.id.as_str()]);
    assert_eq!(values(&sent, "p"), [key(1).public_key().as_str()]);
    assert_eq!(values(&sent, "k"), ["9735"]);
}

#[test]
fn an_unnamed_or_unconfirmed_zap_has_nobody_to_answer() {
    let (mut engine, receipt, _) = zapped(false, true);
    let held = engine.zaps.receipts.get(&engine.store, &receipt.id);
    assert!(held.is_some());
    assert!(reply(&mut engine, 2, &receipt.id).is_err());
    let query = json!({"source":"notifications","account":key(2).public_key()});
    let row = &rows(&engine, query, "n")[0];
    assert_eq!(row["type"], "zap");
    assert!(row["acts"].is_null(), "{row:#}");

    let (mut engine, receipt, _) = zapped(false, false);
    engine.zaps.receipts = Receipts::default();
    assert!(reply(&mut engine, 2, &receipt.id).is_err());
    let what = json!({"k":"reaction","id":receipt.id,"emoji":"+"});
    assert!(publish(&mut engine, 2, what).is_err());
}

#[test]
fn every_zap_row_carries_the_act_to_answer() {
    let (engine, receipt, _) = zapped(false, false);
    let me = key(2).public_key();
    for (name, query) in [
        (
            "notifications",
            json!({"source":"notifications","account":me}),
        ),
        ("zaps", json!({"source":"zaps","show":"me","account":me})),
        (
            "profile",
            json!({"source":"profile","pubkey":me,"show":"zaps","account":me}),
        ),
        (
            "thread",
            json!({"source":"thread","id":receipt.id,"account":me}),
        ),
    ] {
        let rows = rows(&engine, query, name);
        let row = rows
            .iter()
            .find(|r| r["key"] == receipt.id.as_str())
            .unwrap_or_else(|| panic!("{name}: {rows:#?}"));
        let act = match name {
            "notifications" => &row["acts"][0],
            "thread" => &row["selfAct"],
            _ => &row["act"],
        };
        assert_eq!(act["type"], "zap", "{name}: {row:#}");
        assert_eq!(act["id"], receipt.id.as_str());
        assert_eq!(act["actor"]["pubkey"], key(1).public_key());
        assert_eq!(act["amountMsat"], "21000");
        assert_eq!(act["comment"], "signed comment");
        if name == "thread" {
            assert_eq!(row["author"]["pubkey"], key(1).public_key());
            assert_eq!(row["eventContext"][0]["relation"], "zap");
        }
    }
}

#[test]
fn the_zapper_is_told_of_a_reaction_and_a_reply() {
    let (mut engine, receipt, _) = zapped(false, false);
    let what = json!({"k":"reaction","id":receipt.id,"emoji":"+"});
    let liked = publish(&mut engine, 2, what).unwrap();
    let liked = signed_by(2, &liked, 130);
    let answered = reply(&mut engine, 2, &receipt.id).unwrap();
    let answered = signed_by(2, &answered, 131);
    engine.store.insert(liked, None);
    engine.store.insert(answered.clone(), None);
    let zapper = key(1).public_key();
    let news = rows(
        &engine,
        json!({"source":"notifications","account":zapper}),
        "n",
    );
    let of = |kind: &str| news.iter().find(|r| r["type"] == kind);
    let liked = of("reaction").unwrap_or_else(|| panic!("{news:#?}"));
    assert_eq!(liked["target"]["act"]["type"], "zap");
    let answer = of("reply").unwrap_or_else(|| panic!("{news:#?}"));
    assert_eq!(answer["note"]["id"], answered.id.as_str());
    let above = &answer["note"]["eventContext"][0];
    assert_eq!(above["relation"], "reply");
    assert_eq!(above["note"]["selfAct"]["comment"], "signed comment");
    // Nobody else's news: the same reaction does not reach the zapped author.
    let author = json!({"source":"notifications","account":key(2).public_key()});
    let theirs = rows(&engine, author, "n");
    assert!(theirs.iter().all(|r| r["type"] == "zap"));

    // The reply is read in the zap's own thread.
    let thread = json!({"source":"thread","id":receipt.id,"account":zapper});
    let thread = rows(&engine, thread, "t");
    let row = thread.iter().find(|r| r["key"] == answered.id.as_str());
    assert_eq!(row.unwrap()["thread"]["parent"], receipt.id.as_str());
}
