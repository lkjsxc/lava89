#![allow(clippy::expect_used)]
use super::*;
use crate::{engine::wire::Output, store::Store};
use lava89_protocol::{EventTemplate, NostrEvent, finalize_event, parse_secret_key_hex};
use serde_json::{Value, json};

mod aggregation;
mod evidence;
mod flood;
mod lifetime;
mod pressure;
mod redaction;
mod relay_contract;
mod scope;

const NOW: u64 = 100_000;
const MS: u64 = NOW * 1000;
const A: &str = "wss://a.test/";
const B: &str = "wss://b.test/";
const OTHER: &str = "wss://write.test/";

fn engine() -> Engine {
    let mut e = Engine::new();
    e.network.configured_reads = [(A.into(), true), (B.into(), true), (OTHER.into(), false)].into();
    absent(&mut e, &id(1));
    absent(&mut e, &id(900));
    e
}
// The owner's own finished, untruncated list lookup: the only proof of no mute list.
fn absent(e: &mut Engine, account: &str) {
    let filter = lava89_protocol::NostrFilter {
        authors: Some(vec![account.into()]),
        kinds: Some(vec![0, 3, 10000]),
        limit: Some(7),
        ..Default::default()
    };
    let mut request = crate::engine::network::Request::default();
    request.filter = filter.clone();
    request.page_filter = filter;
    (request.asked, request.eose, request.page_limit) = (true, true, 7);
    e.network
        .requests
        .insert(format!("lists:{account}"), request);
}
fn id(n: u64) -> String {
    format!("{n:064x}")
}
fn tag(k: &str, v: &str) -> Vec<String> {
    vec![k.into(), v.into()]
}
// As in window_reuse_test, compact Store fixtures enter after verification.
fn event(n: u64, author: u64, kind: u64, text: &str, tags: Vec<Vec<String>>) -> NostrEvent {
    NostrEvent {
        id: id(n),
        pubkey: id(author),
        kind,
        created_at: NOW,
        content: text.into(),
        tags,
        sig: "0".repeat(128),
    }
}
fn signed(key: u64, kind: u64, text: &str, tags: Vec<Vec<String>>) -> NostrEvent {
    finalize_event(
        &EventTemplate {
            pubkey: None,
            created_at: NOW,
            kind,
            content: text.into(),
            tags,
        },
        &parse_secret_key_hex(&id(key)).expect("synthetic fixture"),
    )
    .expect("signed fixture")
}
fn note(n: u64, author: u64, text: &str) -> NostrEvent {
    event(n, author, 1, text, vec![])
}
fn act(n: u64, actor: u64, kind: u64, target: u64) -> NostrEvent {
    event(n, actor, kind, "", vec![tag("e", &id(target))])
}
fn put(e: &mut Engine, event: NostrEvent) {
    e.store.insert(event, Some(A));
}
fn start(req: &str, cohort: Cohort) -> Start {
    Start {
        req: req.into(),
        query: Query {
            cohort,
            window: Window::H1,
            mode: Mode::CacheOnly,
        },
    }
}
fn wire(out: &(u64, Output)) -> Value {
    let bytes = serde_json::to_vec(&out.1).expect("wire output");
    assert!(bytes.len() <= 16 * 1024);
    serde_json::from_slice(&bytes).expect("json")
}
fn launch(s: &mut Service, e: &Engine, account: &str, cohort: Cohort) -> Value {
    let out = s.start(e, Some(account), 1, start("q", cohort), MS);
    assert_eq!(out.len(), 1);
    let msg = wire(&out[0]);
    assert_eq!(msg["t"], "trending.state");
    assert_eq!(msg["update"]["kind"], "started", "{msg}");
    msg
}
fn pump(s: &mut Service, e: &Engine, account: &str) -> service::Replies {
    for _ in 0..5000 {
        let out = s.pump(e, Some(account), || MS);
        let w = s.last;
        assert!(
            w.visits <= 128
                && w.checks <= 16
                && w.bytes <= 16384
                && w.comparisons <= 65536
                && w.operations <= 256,
            "{w:?}"
        );
        if !out.is_empty() {
            return out;
        }
    }
    unreachable!("scan did not terminate")
}
fn finish(s: &mut Service, e: &Engine, account: &str) -> Value {
    let out = pump(s, e, account);
    assert_eq!(out.len(), 2, "{}", wire(&out[0]));
    assert_eq!((out[0].0, out[1].0), (1, 1));
    let result = wire(&out[0]);
    let terminal = wire(&out[1]);
    assert_eq!(result["update"]["kind"], "snapshot");
    assert_eq!(terminal["update"]["kind"], "finished");
    assert_eq!(result["update"]["outcome"], terminal["update"]["outcome"]);
    assert_eq!(result["update"]["coverage"], terminal["update"]["coverage"]);
    result["update"].clone()
}
fn run(e: &Engine, account: &str, cohort: Cohort) -> Value {
    let mut s = Service::default();
    launch(&mut s, e, account, cohort);
    finish(&mut s, e, account)
}
fn sample(e: &Engine) -> Value {
    run(e, &id(900), Cohort::All)
}
