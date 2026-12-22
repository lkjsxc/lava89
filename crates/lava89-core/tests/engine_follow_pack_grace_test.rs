#![allow(clippy::expect_used)]
//! Local previews and the original signer survive only while authorized.
#[path = "list_fresh/support.rs"]
mod fresh;
#[path = "engine_pins/support.rs"]
mod support;
use fresh::*;
use lava89_core::engine::{
    Engine,
    accounts::Accounts,
    action_window::{Queue, Request, WINDOW_MS, edit::Edit},
    protocol::{Action, FollowSelection, Query},
    query, wire,
};
use serde_json::{Value, json};
use support::{NOW, event};

fn edit(action: Value) -> Edit {
    let action = serde_json::from_value(action).expect("wire edit");
    Edit::read(&action).expect("valid edit").expect("stageable")
}
fn req(name: &str) -> Request {
    Request {
        client: 1,
        req: name.into(),
    }
}
fn setup() -> (Engine, Queue, FollowSelection, Query) {
    let mut e = engine(&event(1, 3, 11, "", vec![p(2)]));
    let pack = event(
        3,
        39089,
        10,
        "",
        vec![vec!["d".into(), "pack".into()], p(3), p(4)],
    );
    let selection = FollowSelection {
        address: Some(format!("39089:{}:pack", pk(3))),
        revision: Some(pack.id.clone()),
        pubkeys: vec![pk(3)],
    };
    e.store.insert(pack, None);
    let q: wire::queries::Query =
        serde_json::from_value(json!({"source":"follow-packs","show":"following","account":pk(1)}))
            .expect("query");
    (
        e,
        Queue::default(),
        selection,
        q.convert().expect("supported"),
    )
}

fn stage(e: &mut Engine, queue: &mut Queue, s: &FollowSelection) {
    let edit = edit(
        json!({"a":"follow.many","as":pk(1),"address":s.address,"revision":s.revision,"pubkeys":s.pubkeys}),
    );
    e.check_follow_selection(&edit.account, s)
        .expect("eligible");
    let label = edit.label(|_| String::new());
    assert_eq!(label.verb, "followMany");
    assert_eq!(label.target.as_deref(), Some("1"));
    queue.stage(req("edit"), edit.clone(), NOW).expect("stage");
    e.preview_action_window(req("edit"), Some(edit));
}

fn dispatch(e: &mut Engine, queue: &mut Queue) {
    let ticket = queue.due(NOW + WINDOW_MS).pop().expect("deadline");
    let mut session = wire::Session::default();
    let command = wire::Input::Act {
        req: ticket.request.req,
        action: ticket.edit.action(),
    };
    for input in session.input(command, e).expect("wire translation") {
        e.input(input, NOW + WINDOW_MS);
    }
}

#[test]
fn preview_and_cancel_only_change_local_following_scope_until_signature() {
    let (mut e, mut queue, s, q) = setup();
    let check = |e: &Engine, visible: bool, committed: bool| {
        let authors = if committed {
            vec![pk(2), pk(3)]
        } else {
            vec![pk(2)]
        };
        assert_eq!(query::filter(&e.store, &q).authors, Some(authors));
        assert_eq!(query::events(&e.store, &q).len(), usize::from(visible));
    };
    check(&e, false, false);
    stage(&mut e, &mut queue, &s);
    check(&e, true, false);
    assert!(queue.cancel(&req("edit"), NOW + 1));
    e.preview_action_window(req("edit"), None);
    check(&e, false, false);
    let out = act(&mut e, &pk(1), Action::FollowMany(s));
    assert!(signed(&out).is_none());
    let frames = sent(&mut e);
    for relay in [FAST, SLOW] {
        answer(&mut e, relay, read(&frames, relay, 3), None, NOW + 150);
    }
    let draft = signed(&e.drain()).expect("draft").clone();
    check(&e, false, false);
    assert_eq!(refused(&support::finish(&mut e, "edit", 1, draft)), None);
    check(&e, true, true);
}

#[test]
fn projected_member_mute_during_grace_prevents_dispatch_and_pending_unmute_cannot_authorize() {
    for on in [true, false] {
        let (mut e, mut queue, mut s, _) = setup();
        s.pubkeys = vec![pk(4)];
        stage(&mut e, &mut queue, &s);
        if !on {
            e.store.insert(event(1, 10000, 12, "", vec![p(4)]), None);
        }
        let mute = edit(
            json!({"a":"mute","as":pk(1),"on":on,"target":{"k":"person","pubkey":pk(4)},"visibility":"public"}),
        );
        e.preview_action_window(req("mute"), Some(mute));
        assert!(e.check_follow_selection(&pk(1), &s).is_err());
        dispatch(&mut e, &mut queue);
        let out = e.drain();
        assert!(refused(&out).is_some());
        assert!(signed(&out).is_none());
        assert!(sent(&mut e).is_empty());
    }
}

#[test]
fn removing_authority_cancels_the_original_grace_or_lookup_even_after_readding() {
    for dispatched in [false, true] {
        let (mut e, mut queue, s, q) = setup();
        stage(&mut e, &mut queue, &s);
        let mut before = Accounts::default();
        before.add("extension", Some(&pk(1))).expect("signer");
        let mut after = before.clone();
        after.remove(&pk(1)).expect("removed");
        let now = NOW + WINDOW_MS + 1;
        if dispatched {
            dispatch(&mut e, &mut queue);
        }
        let removed = e.reconcile_follow_accounts(&before, &after, &mut queue, now);
        after.add("extension", Some(&pk(1))).expect("re-added");
        if dispatched {
            support::error(e.drain(), "cancelled");
            queue.finish(&req("edit")).expect("sending");
            e.preview_action_window(req("edit"), None);
        } else {
            assert_eq!(removed, vec![req("edit")]);
        }
        assert!(queue.is_empty());
        assert!(query::events(&e.store, &q).is_empty());
        e.tick(now + 30_000);
        assert!(signed(&e.drain()).is_none());
    }
}

#[test]
fn retained_follows_beyond_the_relay_filter_survive_two_hundred_newer_empty_packs() {
    let (mut e, _, s, q) = setup();
    let mut follows: Vec<_> = (0..1000)
        .map(|i| vec!["p".into(), format!("{i:064x}")])
        .collect();
    follows.push(p(3));
    e.store.insert(event(1, 3, 20, "", follows), None);
    for i in 0..200 {
        e.store.insert(
            event(3, 39089, 100 + i, "", vec![vec!["d".into(), i.to_string()]]),
            None,
        );
    }
    let authors = query::filter(&e.store, &q).authors.expect("relay authors");
    assert_eq!(authors.len(), 1000);
    assert!(!authors.contains(&pk(3)));
    let local = query::events(&e.store, &q);
    assert_eq!(local.len(), 1);
    assert_eq!(Some(&local[0].id), s.revision.as_ref());
}
