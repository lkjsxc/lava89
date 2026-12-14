//! Act wants name the same exact representatives a row shows, a visible repost included.
#![allow(clippy::expect_used)]
use super::*;
use lava89_protocol::{EventTemplate, NostrEvent, finalize_event, generate_secret_key};
fn signed(at: u64, kind: u64, tags: Vec<Vec<String>>) -> NostrEvent {
    finalize_event(
        &EventTemplate {
            pubkey: None,
            kind,
            created_at: at,
            content: String::new(),
            tags,
        },
        &generate_secret_key(),
    )
    .expect("signed fixture")
}
fn repost_of(at: u64, target: &NostrEvent) -> NostrEvent {
    let tags = [["e", &target.id], ["p", &target.pubkey]]
        .map(|t| t.map(str::to_owned).to_vec())
        .to_vec();
    signed(at, 6, tags)
}

#[test]
fn a_visible_repost_wants_its_own_named_reposters() {
    let mut store = Store::new(100);
    let note = signed(10, 1, vec![]);
    let carried = repost_of(20, &note);
    let of_repost = repost_of(30, &carried);
    for event in [&note, &carried, &of_repost] {
        store.insert(event.clone(), None);
    }
    let query = engine::protocol::Query::default();
    let visible = [store.get(&carried.id).expect("stored")];
    let private = Default::default();
    let order = engine::time_window::Order::new(&store, &query, &private);
    let ids = act_ids(&order, &store, &visible);
    assert!(ids.contains(&carried.id), "{ids:?}");
    assert!(ids.contains(&of_repost.id), "{ids:?}");
}
