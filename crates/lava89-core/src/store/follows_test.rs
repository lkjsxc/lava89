#![allow(clippy::expect_used)]
use super::*;
use crate::{engine::weights::Weights, store::Inserted};
use lava89_protocol::{NostrEvent, follow_entries_from_event, following_count};

fn key(n: usize) -> String {
    format!("{n:064x}")
}

fn list(author: usize, stamp: u64, tags: Vec<Vec<String>>) -> NostrEvent {
    NostrEvent {
        id: format!("{stamp:032x}{author:032x}"),
        pubkey: key(author),
        created_at: stamp,
        kind: 3,
        tags,
        content: String::new(),
        sig: "0".repeat(128),
    }
}

fn tags(keys: impl Iterator<Item = usize>) -> Vec<Vec<String>> {
    keys.map(|n| vec!["p".into(), key(n)]).collect()
}

#[test]
fn packed_keys_match_first_valid_tags_through_replacement_and_removal() {
    let mut store = Store::new(10);
    let pubkey = key(0);
    let mut mixed = tags([13, 8, 13, 2].into_iter());
    mixed[0].extend(["wss://first.test".into(), "first".into()]);
    mixed[2].extend(["wss://later.test".into(), "later".into()]);
    mixed.extend([
        vec!["p".into(), key(175).replace('a', "A")],
        vec![],
        vec!["p".into()],
        vec!["e".into(), key(90)],
        vec!["p".into(), "x".into()],
    ]);
    let original = list(0, 1, mixed);
    let expected = [key(13), key(8), key(2)];
    let entries = follow_entries_from_event(&original);
    assert_eq!(
        entries
            .iter()
            .map(|entry| &entry.pubkey)
            .collect::<Vec<_>>(),
        expected.iter().collect::<Vec<_>>()
    );
    assert_eq!(following_count(&original), expected.len());
    assert_eq!(entries[0].petname.as_deref(), Some("first"));
    assert_eq!(store.insert(original.clone(), None), Inserted::New);
    let held = store.follow_keys(&pubkey).expect("stored list");
    assert_eq!(&*held, &expected);
    assert!(Arc::ptr_eq(
        &held,
        &store.follow_keys(&pubkey).expect("cached list")
    ));
    let new = list(0, 2, tags([4].into_iter()));
    assert_eq!(store.insert(new.clone(), None), Inserted::Replaced);
    assert_eq!(store.follows(&pubkey), Some(vec![key(4)]));
    assert_eq!(store.insert(original.clone(), None), Inserted::Stale);
    assert_eq!(store.follows_cache.borrow().keys, 1);
    store.remove(&new.id);
    assert!(store.follow_keys(&pubkey).is_none());
    assert!(store.follows_cache.borrow().oldest.is_empty());
    assert_eq!(store.insert(original, None), Inserted::New);
    let restored = store.follow_keys(&pubkey).expect("restored list");
    assert_eq!(held, restored);
    assert!(!Arc::ptr_eq(&held, &restored));
}

#[test]
fn oversized_list_bypasses_cache_and_empty_lists_have_an_independent_bound() {
    let mut cache = Cache::default();
    let saved: Arc<[String]> = vec![key(42)].into();
    cache.insert([0; 32], &saved);
    cache.insert([1; 32], &vec![String::new(); MAX_KEYS + 1].into());
    assert_eq!(cache.keys, 1);
    assert_eq!(cache.lists.len(), 1);
    assert!(Arc::ptr_eq(&saved, &cache.lists[&[0; 32]]));
    let empty = Arc::default();
    for n in 1..=MAX_LISTS + 100 {
        let mut id = [0; 32];
        id[..8].copy_from_slice(&(n as u64).to_be_bytes());
        cache.insert(id, &empty);
    }
    assert_eq!(cache.keys, 0);
    assert_eq!(cache.oldest.len(), MAX_LISTS);
    assert_eq!(cache.lists.len(), MAX_LISTS);
    assert_eq!(cache.evictions, 101);
}

#[test]
fn overlapping_weight_graph_exercises_all_lists_across_key_budget() {
    let owner = key(0);
    let private = Default::default();
    for width in [519, 520] {
        let mut store = Store::new(1000);
        assert_eq!(store.insert(list(0, 1, tags(1..=96)), None), Inserted::New);
        for author in 1..=96 {
            let start = 1000 + author - 1;
            assert_eq!(
                store.insert(list(author, 1, tags(start..start + width)), None),
                Inserted::New
            );
        }
        for pass in 1..=2 {
            let weights = Weights::new(&store, &private, Some(&owner));
            for person in 1..=96 {
                assert_eq!(weights.person(&key(person)), 32);
            }
            for person in 1000..1000 + width + 95 {
                assert_eq!(weights.person(&key(person)), 8);
            }
            // Even across the key budget, only the first build reads the 97 lists.
            let cache = store.follows_cache.borrow();
            assert_eq!(cache.hits.get() + cache.misses, 97);
            assert!(cache.keys <= MAX_KEYS);
            if width == 519 {
                assert_eq!((cache.misses, cache.evictions), (97, 0));
            } else {
                assert_eq!((cache.misses, cache.evictions), (97, 1));
                assert_eq!(cache.lists.len(), 96);
            }
            eprintln!(
                "follow cache width={width} pass={pass} hits={} misses={} evictions={} keys={}",
                cache.hits.get(),
                cache.misses,
                cache.evictions,
                cache.keys
            );
        }
    }
}

#[test]
fn follow_scores_track_missing_replaced_and_removed_lists_by_account() {
    let mut store = Store::new(100);
    let private = Default::default();
    let scores = |store: &Store, owner| {
        let weights = Weights::new(store, &private, Some(&key(owner)));
        [1, 2, 3].map(|n| weights.person(&key(n)))
    };
    let owner = list(0, 1, tags([1].into_iter()));
    store.insert(owner.clone(), None);
    assert_eq!(scores(&store, 0), [32, 1, 1]);

    let child = list(1, 1, tags([2].into_iter()));
    store.insert(child.clone(), None);
    assert_eq!(scores(&store, 0), [32, 8, 1]);
    // An unrelated list must leave the graph hot.
    store.insert(list(4, 1, tags([3].into_iter())), None);
    assert_eq!(scores(&store, 0), [32, 8, 1]);
    assert_eq!(store.follows_cache.borrow().hits.get(), 1);
    assert_eq!(scores(&store, 4), [1, 1, 32]);
    assert_eq!(scores(&store, 0), [32, 8, 1]);

    let replacement = list(1, 2, tags([3].into_iter()));
    store.insert(replacement.clone(), None);
    assert_eq!(scores(&store, 0), [32, 1, 8]);
    store.remove(&replacement.id);
    assert_eq!(scores(&store, 0), [32, 1, 1]);
    store.insert(child, None);
    assert_eq!(scores(&store, 0), [32, 8, 1]);
    store.remove(&owner.id);
    assert_eq!(scores(&store, 0), [1, 1, 1]);
}

#[test]
fn shared_follow_scores_leave_interactions_and_private_mutes_live() {
    let mut store = Store::new(100);
    let owner = key(0);
    let mut private = crate::engine::settings::PrivateLists::default();
    let scores = |store: &Store, private: &crate::engine::settings::PrivateLists| {
        let weights = Weights::new(store, private, Some(&owner));
        [0, 1, 2].map(|n| weights.person(&key(n)))
    };
    store.insert(list(0, 1, tags([1].into_iter())), None);
    store.insert(list(1, 1, tags([2].into_iter())), None);
    assert_eq!(scores(&store, &private), [64, 32, 8]);
    for n in [1, 2] {
        let mut note = list(n, 2, vec![]);
        note.kind = 1;
        let mut reaction = list(0, 2 + n as u64, vec![vec!["e".into(), note.id.clone()]]);
        reaction.kind = 7;
        store.insert(reaction, None);
        store.insert(note, None);
    }
    assert_eq!(scores(&store, &private), [64, 32, 16]);
    let mut mute = list(0, 5, vec![]);
    mute.kind = 10000;
    store.insert(mute.clone(), None);
    private.insert(mute.id, tags([1, 2].into_iter()));
    assert_eq!(scores(&store, &private), [64, 0, 0]);
    private.clear();
    store.remove(&list(2, 2, vec![]).id);
    assert_eq!(scores(&store, &private), [64, 32, 8]);
    assert_eq!(store.follows_cache.borrow().hits.get(), 0);
}
