//! A receipt whose recipient's wallet server cannot be asked is shown as unverified, never trusted (owner Post 422653).
#![allow(clippy::expect_used, clippy::unwrap_used)]
#[path = "engine_zaps/common/mod.rs"]
mod common;
mod engine_review_support;
#[path = "engine_zap_flow_support/mod.rs"]
mod support;
use common::*;
use lava89_core::engine::{Engine, protocol as p, wire, zaps::*};
use lava89_core::store::Store;
use serde_json::{Value, json};
use support::{Zap, flow, receipt, receipt_with, request};

/// Provider 2's wallet server is asked and does not answer.
fn silent(store: &Store, providers: &mut Providers, error: Failure, at: u64) {
    let work = providers.sync(store, &[key(2).public_key()], at).unwrap();
    assert!(providers.complete(store, &work.fetch[0], Err(error), at));
}
fn check(receipts: &mut Receipts, store: &Store, providers: &Providers, ids: &[String], now: u64) {
    receipts.sync(store, providers, ids, now).unwrap();
    while receipts.pending() > 0 {
        receipts.advance(store, providers, now, 4);
    }
}

#[test]
fn a_silent_server_leaves_receipts_unverified_until_it_answers() {
    let mut store = Store::new(1000);
    profile(&mut store, 2, "alice@ln.test", 1);
    let honest = receipt(&Zap::default());
    // Signed by a stranger's key: only the server can tell.
    let z = Zap {
        sender: 3,
        at: 101,
        ..Zap::default()
    };
    let forged = receipt_with(&z, &request(&z), "lnbc210000p", 9);
    // The payer's words were changed after signing: refused whoever is asked.
    let mut broken = receipt(&Zap {
        at: 102,
        ..Zap::default()
    });
    let words = broken.tags.iter_mut().find(|t| t[0] == "description");
    let words = &mut words.unwrap()[1];
    *words = words.replace("great", "changed");
    let broken = event(4, 9735, broken.tags, "", 102);
    let ids: Vec<_> = [&honest, &forged, &broken].map(|e| e.id.clone()).to_vec();
    for raw in [honest, forged, broken] {
        store.insert(raw, None);
    }
    let person = Target::Profile {
        pubkey: key(2).public_key(),
    };
    let mut providers = Providers::default();
    let mut receipts = Receipts::default();
    let shown = |receipts: &Receipts, store: &Store| -> Vec<Option<bool>> {
        let of = |id: &String| receipts.shown(store, id).map(|s| s.verified);
        ids.iter().map(of).collect()
    };
    check(&mut receipts, &store, &providers, &ids, 110);
    assert_eq!(
        shown(&receipts, &store),
        [None, None, None],
        "not asked yet"
    );

    silent(&store, &mut providers, Failure::Network, 110);
    check(&mut receipts, &store, &providers, &ids, 111);
    assert_eq!(shown(&receipts, &store), [Some(false), Some(false), None]);
    assert!(ids.iter().all(|id| receipts.get(&store, id).is_none()));
    assert!(receipts.canonical_all(&store).next().is_none());
    let total = receipts.total(&store, &providers, &person, 111);
    assert_eq!((total.sats, total.receipts), (0, 0));

    // Asked again: nothing blinks meanwhile, and the answer settles both.
    let job = providers.sync(&store, &[key(2).public_key()], 171).unwrap();
    check(&mut receipts, &store, &providers, &ids, 171);
    assert_eq!(shown(&receipts, &store), [Some(false), Some(false), None]);
    let job = &job.fetch[0];
    assert!(providers.complete(&store, job, Ok(response(&job.binding, 4)), 171));
    check(&mut receipts, &store, &providers, &ids, 171);
    assert_eq!(shown(&receipts, &store), [Some(true), None, None]);
    assert_eq!(receipts.total(&store, &providers, &person, 171).sats, 21);
}

#[test]
fn a_server_without_zaps_or_an_offline_browser_shows_nothing_unverified() {
    for error in [Failure::Unsupported, Failure::Offline] {
        let mut store = Store::new(1000);
        profile(&mut store, 2, "alice@ln.test", 1);
        let raw = receipt(&Zap::default());
        let ids = [raw.id.clone()];
        store.insert(raw, None);
        let mut providers = Providers::default();
        let mut receipts = Receipts::default();
        silent(&store, &mut providers, error, 110);
        check(&mut receipts, &store, &providers, &ids, 111);
        assert!(receipts.shown(&store, &ids[0]).is_none(), "{error:?}");
    }
}

#[test]
fn an_unverified_zap_goes_when_the_server_says_it_takes_none() {
    let mut store = Store::new(1000);
    profile(&mut store, 2, "alice@ln.test", 1);
    let raw = receipt(&Zap::default());
    let ids = [raw.id.clone()];
    store.insert(raw, None);
    let mut providers = Providers::default();
    let mut receipts = Receipts::default();
    silent(&store, &mut providers, Failure::Network, 110);
    check(&mut receipts, &store, &providers, &ids, 111);
    assert!(receipts.shown(&store, &ids[0]).is_some());
    silent(&store, &mut providers, Failure::Unsupported, 171);
    check(&mut receipts, &store, &providers, &ids, 172);
    assert!(receipts.shown(&store, &ids[0]).is_none());
}

fn unanswered() -> Engine {
    let mut e = Engine::new();
    profile(&mut e.store, 2, "alice@ln.test", 1);
    e.store.insert(receipt(&Zap::default()), None);
    silent(&e.store, &mut e.zaps.providers, Failure::Network, 200);
    e
}

#[test]
fn only_the_readers_own_flow_lists_an_unverified_zap_and_marks_it() {
    let mut e = unanswered();
    let own = flow(&mut e, "me", Some(2));
    assert_eq!(own.len(), 1, "{own:?}");
    assert_eq!(own[0]["unverified"], true);
    assert_eq!(own[0]["amountMsat"], "21000");
    assert_eq!(own[0]["sender"]["pubkey"], key(1).public_key());
    assert!(own[0].get("act").is_none(), "nothing to answer yet");
    // Anyone could fill everyone's list with amounts nobody vouches for.
    assert!(flow(&mut e, "global", None).is_empty());
}

#[test]
fn a_notification_says_it_is_unverified_and_raises_no_mark() {
    let mut e = unanswered();
    flow(&mut e, "me", Some(2));
    let account = key(2).public_key();
    let mut session = wire::Session::default();
    let query = json!({"source":"notifications","account":account});
    let open = serde_json::from_value(json!({"t":"open","sub":"n","query":query})).unwrap();
    session.input(open, &e).unwrap();
    let out = session.output(
        p::Output::Rows {
            sub: "n".into(),
            items: vec![],
            at_top: true,
            at_bottom: false,
        },
        &e,
    );
    let rows: Vec<Value> = out
        .into_iter()
        .map(|m| serde_json::to_value(m).unwrap())
        .flat_map(|m| m["rows"].as_array().cloned().unwrap_or_default())
        .collect();
    assert_eq!(rows.len(), 1, "{rows:?}");
    assert_eq!(rows[0]["zapReceipt"]["verification"], "unverified");
    assert_eq!(rows[0]["sats"], 21);
    assert_eq!(rows[0]["unread"], false);
    assert!(rows[0].get("acts").is_none());
    assert_eq!(wire::unread_count(&e, &account), 0);
}

#[test]
fn an_unverified_zap_is_read_again_when_the_recipients_newer_profile_arrives() {
    // The payer's client named the address the recipient has today; a relay sent the older profile first.
    let z = Zap::default();
    let mut request: lava89_nips::event::Event = serde_json::from_str(&request(&z)).unwrap();
    request.data.tags.push(tag(&["lnurl", "alice@new.test"]));
    let request = request.data.sign(&key(z.sender), &[8; 32]).unwrap();
    let raw = receipt_with(&z, &request.to_json().unwrap(), "lnbc210000p", 4);
    let mut e = Engine::new();
    profile(&mut e.store, 2, "alice@old.test", 1);
    e.store.insert(raw, None);
    silent(&e.store, &mut e.zaps.providers, Failure::Network, 200);
    assert!(flow(&mut e, "me", Some(2)).is_empty(), "another address");
    profile(&mut e.store, 2, "alice@new.test", 2);
    silent(&e.store, &mut e.zaps.providers, Failure::Network, 210);
    let own = flow(&mut e, "me", Some(2));
    assert_eq!(own.len(), 1, "{own:?}");
    assert_eq!(own[0]["unverified"], true);
}
