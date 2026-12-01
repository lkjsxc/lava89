//! Optional body filters retain their Unicode and empty-term semantics.
#![allow(clippy::expect_used)]
mod engine_review_support;
use engine_review_support::event;
use lava89_core::engine::{
    Engine,
    protocol::{Query, Source},
    query,
};
use serde_json::{Value, json};

fn fixture() -> (Engine, [String; 3]) {
    let notes = [
        event(
            30,
            1,
            "CAFÉ İSTANBUL ΣΟΣ 猫 Straße BLUE quiet morning",
            vec![],
        ),
        event(20, 1, "blue CAFE ISTANBUL 猫 STRASSE", vec![]),
        event(10, 1, "", vec![]),
    ];
    let ids = notes.each_ref().map(|note| note.id.clone());
    let mut engine = Engine::new();
    for note in notes {
        assert_eq!(
            engine.store.insert(note, None),
            lava89_core::store::Inserted::New
        );
    }
    (engine, ids)
}

fn check(engine: &Engine, ids: &[String; 3], filters: Value, expected: &[usize]) {
    let found: Vec<_> = query::events(
        &engine.store,
        &Query {
            source: Source::Global,
            filters: serde_json::from_value(filters.clone()).expect("filters"),
            ..Default::default()
        },
    )
    .into_iter()
    .map(|note| note.id.clone())
    .collect();
    assert_eq!(
        found,
        expected
            .iter()
            .map(|at| ids[*at].clone())
            .collect::<Vec<_>>(),
        "filters: {filters}"
    );
}

#[test]
fn absent_and_empty_phrase_lists_do_not_restrict_notes() {
    let (engine, ids) = fixture();
    for filters in [
        json!({}),
        json!({"phrases":null,"exclude":null}),
        json!({"phrases":[]}),
        json!({"exclude":[]}),
        json!({"phrases":[],"exclude":[]}),
        json!({"phrases":null,"exclude":[]}),
        json!({"phrases":[],"exclude":null}),
    ] {
        check(&engine, &ids, filters, &[0, 1, 2]);
    }
    // Skipping normalization must still evaluate the remaining predicates.
    check(
        &engine,
        &ids,
        json!({"phrases":[],"exclude":[],"has":["image"]}),
        &[],
    );
}

#[test]
fn phrase_and_exclusion_matching_preserves_unicode_lowercase() {
    let (engine, ids) = fixture();
    for (filters, expected) in [
        (
            json!({"phrases":["café","i\u{307}stanbul","σος","猫"]}),
            vec![0],
        ),
        (json!({"phrases":["STRASSE"]}), vec![1]),
        (json!({"phrases":["ΣΟσ"]}), vec![]),
        (json!({"exclude":["CAFÉ"]}), vec![1, 2]),
        (json!({"exclude":["i\u{307}stanbul"]}), vec![1, 2]),
        (json!({"phrases":["猫"],"exclude":["CAFÉ"]}), vec![1]),
        (json!({"phrases":["café"],"exclude":["STRASSE"]}), vec![0]),
        (json!({"phrases":["café","missing"]}), vec![]),
    ] {
        check(&engine, &ids, filters, &expected);
    }
}

#[test]
fn empty_string_elements_remain_active_terms() {
    let (engine, ids) = fixture();
    for (filters, expected) in [
        (json!({"phrases":[""]}), vec![0, 1, 2]),
        (json!({"phrases":["","CAFÉ"]}), vec![0]),
        (json!({"phrases":["missing",""]}), vec![]),
        (json!({"exclude":[""]}), vec![]),
        (json!({"phrases":[],"exclude":[""]}), vec![]),
        (json!({"exclude":["missing",""]}), vec![]),
        (json!({"phrases":[""],"exclude":["CAFÉ"]}), vec![1, 2]),
    ] {
        check(&engine, &ids, filters, &expected);
    }
}

#[test]
fn text_words_keep_case_insensitive_all_word_matching() {
    let (engine, ids) = fixture();
    for (filters, expected) in [
        (json!({"text":"BLUE CAFÉ"}), vec![0]),
        (json!({"text":"blue 猫"}), vec![0, 1]),
        (json!({"text":"BLU AFÉ"}), vec![0]),
        (json!({"text":"blue missing"}), vec![]),
        (json!({"text":""}), vec![0, 1, 2]),
        (json!({"text":" \t\n "}), vec![0, 1, 2]),
        (
            json!({"text":"İSTANBUL","phrases":[],"exclude":[]}),
            vec![0],
        ),
        (json!({"text":"STRASSE"}), vec![1]),
        (
            json!({"text":"blue 猫","phrases":["quiet morning"],"exclude":["missing"]}),
            vec![0],
        ),
        (json!({"text":"blue","exclude":[""]}), vec![]),
    ] {
        check(&engine, &ids, filters, &expected);
    }
}
