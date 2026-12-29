//! A zap accepted before its event was here is held against that event when it arrives, whoever its provider is by then
//! (owner Post 422653). Saved refusals of older rules do not outlive them.
#![allow(clippy::unwrap_used)]
#[path = "engine_zaps/common/mod.rs"]
mod common;
use common::*;
use lava89_core::cache::context::{Context, Limits, merge_contexts, read_contexts};
use lava89_core::{engine::zaps::*, store::Store};
use lava89_protocol::NostrEvent;
use serde_json::json;
use sha2::{Digest, Sha256};

/// A receipt of person 2 for whatever `name` and `value` say, and nothing of it here.
fn zapping(name: &str, value: &str) -> (Store, Providers, String) {
    let (mut store, providers, note) = setup();
    let mut prepared = prepared(&store, &providers, &note, 100);
    let tags = &mut prepared.event.tags;
    tags.retain(|t| !matches!(t[0].as_str(), "e" | "a" | "k"));
    tags.push(tag(&[name, value]));
    let raw = common::receipt(&prepared, 110);
    let id = raw.id.clone();
    store.insert(raw, None);
    (store, providers, id)
}
fn check(receipts: &mut Receipts, store: &Store, providers: &Providers, id: &str) -> bool {
    receipts.sync(store, providers, &[id.into()], 120).unwrap();
    receipts.advance(store, providers, 120, 4);
    receipts.get(store, id).is_some()
}
/// The host tag of a stream published by `publisher`.
fn stream(publisher: u8, host: u8) -> NostrEvent {
    let host = key(host).public_key();
    let tags = vec![
        tag(&["d", "show"]),
        tag(&["title", "On air"]),
        tag(&["status", "live"]),
        tag(&["p", &host, "", "Host"]),
    ];
    event(publisher, 30311, tags, "", 90)
}

#[test]
fn an_arrival_settles_the_zap_even_after_its_provider_is_gone() {
    for honest in [true, false] {
        let author = if honest { 2 } else { 3 };
        let note = event(author, 1, vec![], "late", 5);
        let (mut store, providers, id) = zapping("e", &note.id);
        let mut receipts = Receipts::default();
        assert!(check(&mut receipts, &store, &providers, &id));
        // The recipient moved to another wallet, so today's provider would refuse the receipt.
        profile(&mut store, 2, "alice@elsewhere.test", 2);
        store.insert(note.clone(), None);
        let gone = Providers::default();
        assert_eq!(check(&mut receipts, &store, &gone, &id), honest);
        let target = Target::Event { id: note.id };
        let total = receipts.total(&store, &gone, &target, 120);
        let counted = usize::from(honest);
        assert_eq!((total.receipts, total.unverified), (counted, 0));
    }
}

#[test]
fn a_stream_accepts_zaps_to_the_host_it_names_and_to_nobody_else() {
    for (host, stands) in [(2, true), (3, false)] {
        let live = stream(5, host);
        let address = format!("30311:{}:show", key(5).public_key());
        let (mut store, providers, id) = zapping("a", &address);
        let mut receipts = Receipts::default();
        assert!(check(&mut receipts, &store, &providers, &id));
        store.insert(live, None);
        assert_eq!(
            check(&mut receipts, &store, &providers, &id),
            stands,
            "host {host}"
        );
    }
}

#[test]
fn a_newer_revision_of_an_address_can_accept_what_an_older_one_refused() {
    let address = format!("30023:{}:post", key(5).public_key());
    let (mut store, providers, id) = zapping("a", &address);
    let mut receipts = Receipts::default();
    let named = |split: Option<u8>, at| {
        let mut tags = vec![tag(&["d", "post"])];
        tags.extend(split.map(|k| tag(&["zap", &key(k).public_key(), ""])));
        event(5, 30023, tags, "text", at)
    };
    store.insert(named(None, 50), None);
    assert!(!check(&mut receipts, &store, &providers, &id));
    assert!(!check(&mut receipts, &store, &providers, &id), "stays so");
    store.insert(named(Some(2), 60), None);
    assert!(check(&mut receipts, &store, &providers, &id));
}

#[test]
fn a_refusal_saved_by_older_rules_is_checked_again_and_replaced() {
    let (mut store, providers, target) = setup();
    let raw = common::receipt(&prepared(&store, &providers, &target, 100), 110);
    store.insert(raw.clone(), None);
    let Target::Event { id: note } = &target else {
        unreachable!()
    };
    let mut receipts = Receipts::default();
    assert!(check(&mut receipts, &store, &providers, &raw.id));
    let mut fresh = Context::capture(&store, note, 100).unwrap().unwrap();
    receipts.checkpoint(&store, &mut fresh).unwrap();
    // The same receipt as 0.4.268 saved it: refused, and no word on the rules.
    let refused = json!({"decision":"rejected"});
    let mut old = serde_json::to_value(&fresh.zaps[0]).unwrap();
    let text = |v: &serde_json::Value| v.as_str().unwrap().to_owned();
    // Field order is part of the digest, as the record writes it.
    let bytes = format!(
        "[\"lkjstr-zap-context-1\",{},{},{refused}]",
        json!(text(&old["id"])),
        json!(text(&old["raw"]))
    );
    old["digest"] = json!(lava89_nips::hex(&Sha256::digest(bytes)));
    old["decision"] = refused;
    let old: lava89_core::cache::zaps::ReceiptRecord = serde_json::from_value(old).unwrap();
    assert!(old.pending());
    let mut stale = Context::capture(&store, note, 100).unwrap().unwrap();
    let mut undecided = Receipts::default();
    undecided
        .sync(
            &store,
            &Providers::default(),
            std::slice::from_ref(&raw.id),
            120,
        )
        .unwrap();
    undecided.checkpoint(&store, &mut stale).unwrap();
    stale.zaps[0] = old;
    let merge = |base: Option<&str>, next: &Context| {
        let next = std::slice::from_ref(next);
        merge_contexts(base, next, &[], &"1".repeat(64), Limits::default())
    };
    // The token covers digests, so rebuild it as the older build would have.
    let mut value = serde_json::to_value(&stale).unwrap();
    let rows: Vec<_> = stale.rows.iter().map(|r| r.id.clone()).collect();
    let token = json!([
        "lkjstr-read-context-1",
        stale.target,
        stale.author,
        stale.lineage,
        stale.generation,
        rows,
        [[stale.zaps[0].id, stale.zaps[0].digest]]
    ]);
    value["token"] = json!(lava89_nips::hex(&Sha256::digest(token.to_string())));
    let stale: Context = serde_json::from_value(value).unwrap();
    let journal = merge(None, &stale).unwrap();
    let next = merge(Some(&journal), &fresh).unwrap();
    let saved = read_contexts(Some(&next)).unwrap().remove(0);
    assert!(!saved.zaps[0].pending());
    assert_eq!(saved.zaps[0].digest, fresh.zaps[0].digest);
}

#[test]
fn a_zap_of_a_long_article_is_counted() {
    // 22,000 Japanese characters: 66,000 bytes, more than a wallet server may answer with.
    let tags = vec![tag(&["d", "long"]), tag(&["title", "Long"])];
    let article = event(2, 30023, tags, &"あ".repeat(22_000), 90);
    let (mut store, providers, id) = zapping("e", &article.id);
    let target = Target::Event {
        id: article.id.clone(),
    };
    let mut receipts = Receipts::default();
    assert!(check(&mut receipts, &store, &providers, &id));
    store.insert(article, None);
    assert!(check(&mut receipts, &store, &providers, &id), "kept");
    let total = receipts.total(&store, &providers, &target, 120);
    assert_eq!((total.sats, total.receipts, total.unverified), (21, 1, 0));
}
