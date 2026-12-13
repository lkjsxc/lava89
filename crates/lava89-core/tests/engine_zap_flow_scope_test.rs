#![allow(clippy::unwrap_used, clippy::expect_used)]
//! The `zaps` source: scopes, mutes and the relay filters they ask for.
#[path = "engine_zaps/common/mod.rs"]
mod common;
mod engine_review_support;
#[path = "engine_zap_flow_support/mod.rs"]
mod support;
use common::{event, key, tag};
use lava89_core::engine::Engine;
use serde_json::{Value, json};
use support::{Zap, engine, flow, receipt};

#[test]
fn scopes_follow_the_reader_and_mutes_hide_people() {
    let mut e = engine(&[1, 3, 7]);
    let to_me = receipt(&Zap {
        recipient: 1,
        sender: 6,
        at: 110,
        ..Zap::default()
    });
    let from_me = receipt(&Zap {
        sender: 1,
        recipient: 7,
        at: 111,
        ..Zap::default()
    });
    let to_friend = receipt(&Zap {
        sender: 6,
        recipient: 3,
        at: 112,
        ..Zap::default()
    });
    let strangers = receipt(&Zap {
        sender: 6,
        recipient: 7,
        at: 113,
        ..Zap::default()
    });
    for r in [&to_me, &from_me, &to_friend, &strangers] {
        e.store.insert(r.clone(), None);
    }
    e.store.insert(
        event(1, 3, vec![tag(&["p", &key(3).public_key()])], "", 10),
        None,
    );
    let keys = |rows: Vec<Value>| {
        rows.iter()
            .map(|r| r["key"].as_str().unwrap().to_owned())
            .collect::<Vec<_>>()
    };
    assert_eq!(
        keys(flow(&mut e, "me", Some(1))),
        vec![from_me.id.clone(), to_me.id.clone()]
    );
    assert_eq!(
        keys(flow(&mut e, "following", Some(1))),
        vec![to_friend.id.clone()]
    );
    assert_eq!(flow(&mut e, "global", Some(1)).len(), 4);
    assert!(flow(&mut e, "me", None).is_empty());
    e.store.insert(
        event(1, 10000, vec![tag(&["p", &key(6).public_key()])], "", 11),
        None,
    );
    assert_eq!(
        keys(flow(&mut e, "global", Some(1))),
        vec![from_me.id.clone()]
    );
}

fn requests(scope: &str, account: Option<u8>, setup: impl FnOnce(&mut Engine)) -> Vec<Value> {
    let mut e = Engine::new();
    setup(&mut e);
    e.network
        .configure(vec![engine_review_support::RELAY.into()], 200_000);
    let _ = flow(&mut e, scope, account);
    e.network.connected(engine_review_support::RELAY, 210_001);
    for t in 0..20 {
        e.tick(210_002 + t * 500);
    }
    let all = engine_review_support::frames(&mut e);
    all.into_iter()
        .filter(|f| f[0] == "REQ")
        .flat_map(|f| f.as_array().unwrap()[2..].to_vec())
        .filter(|f| f["kinds"] == json!([9735]))
        .collect()
}

#[test]
fn relays_are_asked_for_receipts_in_scope() {
    let global = requests("global", None, |_| {});
    assert!(
        global
            .iter()
            .any(|f| f.get("#p").is_none() && f["limit"] == 200),
        "{global:?}"
    );
    let me = key(1).public_key();
    let mine = requests("me", Some(1), |_| {});
    assert!(mine.iter().any(|f| f["#p"] == json!([me])), "{mine:?}");
    assert!(mine.iter().any(|f| f["#P"] == json!([me])), "{mine:?}");
    let friend = key(3).public_key();
    let follows = requests("following", Some(1), |e| {
        e.store
            .insert(event(1, 3, vec![tag(&["p", &friend])], "", 10), None);
    });
    assert!(
        follows.iter().any(|f| f["#p"] == json!([friend])),
        "{follows:?}"
    );
    assert!(
        follows.iter().any(|f| f["#P"] == json!([friend])),
        "{follows:?}"
    );
    assert!(
        follows
            .iter()
            .all(|f| f.get("#p").is_some() || f.get("#P").is_some()),
        "{follows:?}"
    );
}
