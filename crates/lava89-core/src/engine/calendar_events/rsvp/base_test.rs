//! Over-cap retained answers: deferred admission can keep more matching own
//! revisions than the tally reads until the next pressure pass trims them, and
//! the reader's own answer is still found among them.
use super::super::{identifier, mine};
use super::Base;
use crate::engine::Engine;
use lava89_protocol::NostrEvent;

const ME: &str = "09090909090909090909090909090909090909090909090909090909090909aa";

fn answer(n: u64, d: &str, to: &str, status: &str, at: u64) -> NostrEvent {
    NostrEvent {
        id: format!("{n:064x}"),
        pubkey: ME.into(),
        created_at: at,
        kind: super::KIND,
        tags: vec![
            vec!["d".into(), d.into()],
            vec!["a".into(), to.into()],
            vec!["status".into(), status.into()],
        ],
        content: String::new(),
        sig: "0".repeat(128),
    }
}

#[test]
fn a_valid_answer_behind_more_newer_malformed_ones_than_the_tally_reads_is_found() {
    let mut e = Engine::new();
    let to = format!("31923:{}:talk", "01".repeat(32));
    let legacy = answer(1, "first", &to, "accepted", 100);
    e.store.insert(legacy.clone(), None);
    // Admitted as the engine admits relay events, before a pressure pass trims.
    for n in 0..4001 {
        let bad = answer(10 + n, &format!("bad-{n}"), &to, "maybe", 20_000 + n);
        e.store.insert_deferred(bad, None);
    }
    assert!(e.store.get(&legacy.id).is_some(), "not trimmed yet");
    let found = mine(&e.store, ME, &to).map(|(ev, _)| ev.id.clone());
    assert_eq!(found, Some(legacy.id.clone()));
    // An accepted answer at the reader's own d is the current one, not superseded.
    let sent = answer(9_999, &identifier(&to), &to, "declined", 101);
    e.store.insert_deferred(sent.clone(), None);
    assert!(Base::read(&e.store, ME, &to).is(&sent));
}
