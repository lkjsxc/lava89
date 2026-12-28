#![allow(clippy::expect_used)]
use super::*;
use crate::engine::{query, wire};
use serde_json::{Value, json};

fn id(n: u64) -> String {
    format!("{n:064x}")
}

fn fixture() -> Store {
    let mut store = Store::new(100);
    for (number, author, kind, content, tags) in [
        (1, 10, 0, r#"{"name":"Bob"}"#, json!([])),
        (2, 20, 0, r#"{"name":"Alice"}"#, json!([])),
        (3, 20, 3, "", json!([["p", id(10)]])),
        (
            4,
            10,
            1,
            "blue night sky https://example.org/photo.png",
            json!([["p", id(20)], ["t", "CAT"], ["t", "blue"]]),
        ),
        (
            5,
            20,
            1,
            "こんにちは",
            json!([["e", id(4), "", "reply"], ["p", id(10)]]),
        ),
        (
            6,
            20,
            30023,
            "blue sky https://example.org/blog",
            json!([["d", "one"], ["l", "fr"]]),
        ),
    ] {
        store.insert(
            NostrEvent {
                id: id(number),
                pubkey: id(author),
                kind,
                content: content.into(),
                created_at: number,
                tags: serde_json::from_value(tags).expect("tags"),
                sig: "0".repeat(128),
            },
            None,
        );
    }
    store
}

fn search(terms: Value) -> Query {
    serde_json::from_value::<wire::queries::Query>(
        json!({"source":"search","account":id(20),"terms":terms}),
    )
    .expect("wire")
    .convert()
    .expect("search")
}

fn ids(store: &Store, q: &Query) -> Vec<u64> {
    query::events(store, q)
        .iter()
        .map(|e| e.created_at)
        .collect()
}

#[test]
fn each_predicate_and_its_complement() {
    let store = fixture();
    for (key, value, expected) in [
        ("text", "NIGHT SKY", vec![4]),
        ("text", "blue sky", vec![6]),
        ("from", "bob", vec![4]),
        ("from", "follows", vec![4]),
        ("from", "nobody", vec![]),
        ("from", "me", vec![6, 5]),
        ("to", "me", vec![4]),
        ("to", "Bob", vec![5]),
        ("tag", "cat", vec![4]),
        ("is", "post", vec![4]),
        ("is", "reply", vec![5]),
        ("is", "article", vec![6]),
        ("has", "image", vec![4]),
        ("has", "media", vec![4]),
        ("has", "link", vec![6]),
        ("lang", "fr", vec![6]),
        ("lang", "ja", vec![5]),
        ("lang", "en", vec![6, 4]),
        ("since", "4001", vec![6, 5]),
        ("until", "5000", vec![5, 4]),
    ] {
        for not in [false, true] {
            let q = search(json!([{"key":key,"values":[value],"not":not}]));
            let want: Vec<_> = [6, 5, 4]
                .into_iter()
                .filter(|n| expected.contains(n) != not)
                .collect();
            assert_eq!(ids(&store, &q), want, "{key} {value} {not}");
        }
    }
}

#[test]
fn a_poll_is_a_post() {
    let mut store = fixture();
    store.insert(
        NostrEvent {
            id: id(7),
            pubkey: id(10),
            kind: 1068,
            content: "Which sky?".into(),
            created_at: 7,
            tags: vec![vec!["option".into(), "a".into(), "Blue".into()]],
            sig: "0".repeat(128),
        },
        None,
    );
    for (value, not, want) in [
        ("post", false, vec![7, 4]),
        ("post", true, vec![6, 5]),
        ("reply", false, vec![5]),
    ] {
        let q = search(json!([{"key":"is","values":[value],"not":not}]));
        assert_eq!(ids(&store, &q), want, "{value} {not}");
    }
}

#[test]
fn relay_uses_all_positive_text_and_only_safe_narrowing() {
    let store = fixture();
    let npub = lava89_protocol::encode_npub(&id(10)).expect("npub");
    let q = search(json!([
        {"key":"text","values":["blue"],"not":false},
        {"key":"text","values":["night sky"],"not":false},
        {"key":"text","values":["rain"],"not":true},
        {"key":"from","values":[npub],"not":false},
        {"key":"to","values":["bob","me"],"not":false},
        {"key":"tag","values":["cat","dog"],"not":false},
        {"key":"is","values":["post"],"not":false},
        {"key":"since","values":["3001"],"not":false},
        {"key":"until","values":["4999"],"not":false},
    ]));
    let f = query::filter(&store, &q);
    assert_eq!(f.search.as_deref(), Some("blue night sky"));
    assert_eq!(f.authors, Some(vec![id(10)]));
    assert_eq!(f.tags["p"], [id(10), id(20)]);
    assert_eq!(f.tags["t"], ["cat", "dog"]);
    assert_eq!(f.kinds, Some(vec![1, 1068]));
    assert_eq!((f.since, f.until), (Some(4), Some(4)));
    assert_eq!(ids(&store, &q), [4]);
    let mut old = search(json!([]));
    old.filters.phrases = Some(vec!["night sky".into()]);
    assert_eq!(
        query::filter(&store, &old).search.as_deref(),
        Some("night sky")
    );
    old.filters.text = Some("blue sky".into());
    assert_eq!(
        query::filter(&store, &old).search.as_deref(),
        Some("blue sky night sky")
    );
}

#[test]
fn unresolved_people_never_widen_a_relay_request() {
    let store = fixture();
    let q = |key: &str, not| {
        search(json!([{"key":key,"values":["nobody"],"not":not},
            {"key":"from","values":["Bob"],"not":false}]))
    };
    assert_eq!(
        query::filter(&store, &q("from", false)).authors,
        Some(vec![id(10)])
    );
    assert_eq!(query::filter(&store, &q("to", false)).authors, Some(vec![]));
    assert_eq!(
        query::filter(&store, &q("to", true)).authors,
        Some(vec![id(10)])
    );
    let absent = search(json!([{"key":"from","values":["nobody"],"not":false}]));
    assert_eq!(query::filter(&store, &absent).authors, Some(vec![]));
}

#[test]
fn single_value_keys_union_and_repeated_tags_intersect() {
    let store = fixture();
    let mut q = search(json!([]));
    for (key, value) in [
        ("from", "Bob"),
        ("from", "Alice"),
        ("lang", "ja"),
        ("lang", "en"),
        ("is", "post"),
        ("is", "reply"),
    ] {
        q.filters.terms.push(SearchTerm {
            key: key.into(),
            not: false,
            values: vec![value.into()],
        });
    }
    assert_eq!(ids(&store, &q), [5, 4]);
    for (tag, expected) in [("blue", vec![4]), ("cat", vec![4]), ("dog", vec![])] {
        q.filters.terms.push(SearchTerm {
            key: "tag".into(),
            not: false,
            values: vec![tag.into()],
        });
        assert_eq!(ids(&store, &q), expected);
    }
}

#[test]
fn repost_matches_placement_and_visible_content() {
    let mut store = fixture();
    store.insert(
        NostrEvent {
            id: id(7),
            pubkey: id(20),
            kind: 6,
            created_at: 7,
            content: String::new(),
            tags: vec![vec!["e".into(), id(4)]],
            sig: "0".repeat(128),
        },
        None,
    );
    let q = |not| {
        search(json!([{"key":"is","values":["repost"],"not":not},
        {"key":"has","values":["image"],"not":false}]))
    };
    assert_eq!(ids(&store, &q(false)), [4]);
    let placed =
        |exclude| query::events_with_placement(&store, &q(exclude), &Default::default())[0].1;
    assert_eq!(placed(false), 7);
    assert_eq!(placed(true), 4);
}
