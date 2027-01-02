use super::*;

#[test]
fn spam_limits_votes_before_dictionary_and_deduplicates_modalities() {
    let mut e = engine();
    let repeated = event(
        100,
        1,
        1,
        &"orchard ".repeat(100),
        vec![tag("t", "Trees"); 8],
    );
    put(&mut e, repeated.clone());
    put(&mut e, repeated);
    put(&mut e, note(99, 1, "orchard"));
    let lone = sample(&e);
    assert_eq!(lone["coverage"]["termPairs"], 2);
    assert_eq!(lone["result"]["terms"], json!([]));
    put(&mut e, event(101, 2, 1, "orchard", vec![tag("t", "trees")]));
    for i in 1..=33 {
        put(&mut e, note(i, 10, ""));
        put(&mut e, act(200 + i, 11, 7, i));
    }
    for (i, s) in ["+", "-", "🌿"].into_iter().enumerate() {
        put(
            &mut e,
            event(300 + i as u64, 11, 7, s, vec![tag("e", &id(33))]),
        );
    }
    for (n, actor, kind, target) in [
        (310, 11, 6, 33),
        (311, 11, 6, 33),
        (312, 10, 7, 33),
        (313, 12, 7, 33),
        (314, 12, 7, 313),
    ] {
        put(&mut e, act(n, actor, kind, target));
    }
    for (i, bad) in [
        tag("e", "bad"),
        tag("p", &id(404)),
        tag("k", "6"),
        vec!["e".into(), id(33), "".into(), "".into(), id(15)],
    ]
    .into_iter()
    .enumerate()
    {
        put(
            &mut e,
            event(320 + i as u64, 20, 7, "", vec![tag("e", &id(33)), bad]),
        );
    }
    let out = sample(&e);
    assert_eq!(out["coverage"]["targetPairs"], 33);
    assert_eq!(out["coverage"]["termPairs"], 4);
    assert_eq!(out["result"]["hashtags"][0]["uniqueAuthors"], 2);
    assert_eq!(out["result"]["terms"][0]["uniqueAuthors"], 2);
    let rows = out["result"]["notes"].as_array().expect("notes");
    assert_eq!(rows.len(), 32);
    assert_eq!(rows[0]["id"], id(33));
    assert_eq!(rows[0]["reactionAuthors"], 2);
    assert_eq!(rows[0]["repostAuthors"], 1);
    assert_eq!(rows[0]["engagementAuthors"], 2);
    assert!(rows.iter().all(|row| row["id"] != id(1)));
    let (mut votes, _) = votes::Votes::reserve(0).expect("charged");
    let mut c = Coverage::default();
    for i in 0..3 {
        let keys = (0..16)
            .map(|j| (TermKind::Latin, format!("key{}", i * 16 + j)))
            .collect();
        votes.note(
            &note(i, 100, ""),
            keys,
            &mut c,
            &mut budget::Work::default(),
        );
    }
    assert_eq!(
        (votes.terms.len(), c.term_pairs, c.resource_omitted),
        (32, 32, 0)
    );
}

#[test]
fn a_hashtag_ending_in_sigma_is_one_key_in_any_case() {
    let mut e = engine();
    for (n, text) in [(1, "ΕΛΛΆΣ"), (2, "Ελλάς"), (3, "ελλάς")] {
        put(&mut e, event(n, n, 1, "", vec![tag("t", text)]));
    }
    assert_eq!(
        sample(&e)["result"]["hashtags"],
        json!([{"kind":"hashtag","key":"ελλάς","uniqueAuthors":3}])
    );
}

#[test]
fn multilingual_normalization_fragments_exclusions_and_namespace_ties() {
    let mut e = engine();
    let text = "最高の天気、Nostrで分散型SNS ＮＯＳＴＲ";
    for i in 1..=2 {
        put(
            &mut e,
            event(
                i,
                i,
                1,
                text,
                vec![tag("t", " #ＮＯＳＴＲ "), tag("t", "nostr")],
            ),
        );
        put(
            &mut e,
            note(
                10 + i,
                i,
                "カタカナ, café! #inline the and is to a 123 🍀 \
            https://forbidden.test/leak WSS://other.test/path nostr:npub1sensitive \
            nsec1sensitive note1private naddr1hidden ＨＴＴＰＳ：／／domain.test/x \
            ＮＯＳＴＲ：nevent1leak NPUB1malformed NPROFILE1hidden nrelay1hidden",
            ),
        );
    }
    put(&mut e, note(20, 3, &format!("nostr {}", "x".repeat(4096))));
    let out = sample(&e);
    assert_eq!(out["coverage"]["oversized"], 1);
    assert_eq!(out["outcome"]["reasons"], json!(["oversize"]));
    assert_eq!(
        out["result"]["hashtags"],
        json!([{"kind":"hashtag","key":"nostr","uniqueAuthors":2}])
    );
    let mut expected = vec![
        "最高",
        "高の",
        "の天",
        "天気",
        "最高の",
        "高の天",
        "の天気",
        "nostr",
        "で分",
        "分散",
        "散型",
        "で分散",
        "分散型",
        "sns",
        "カタカナ",
        "café",
        "inline",
    ];
    expected.sort_unstable();
    let rows = out["result"]["terms"].as_array().expect("terms");
    let keys = rows
        .iter()
        .map(|r| r["key"].as_str().expect("key"))
        .collect::<Vec<_>>();
    assert_eq!(keys, expected);
    for row in rows {
        assert_eq!(row["uniqueAuthors"], 2);
        let k = row["key"].as_str().expect("key");
        assert!(k.len() <= 96);
        assert_eq!(
            row["kind"],
            if k.starts_with(|c: char| c.is_ascii()) {
                "latin"
            } else {
                "japaneseFragment"
            }
        );
    }
}

#[test]
fn repost_word_mutes_apply_to_the_note_and_ignore_serialization_fields() {
    for (word, count) in [("content", 1), ("orchard", 0)] {
        let mut e = engine();
        let msg = note(1, 1, "orchard");
        let json = serde_json::to_string(&msg).expect("json");
        put(&mut e, msg);
        put(&mut e, event(2, 900, 10000, "", vec![tag("word", word)]));
        put(&mut e, act(3, 3, 7, 1));
        put(&mut e, event(4, 4, 6, &json, vec![tag("e", &id(1))]));
        assert_eq!(sample(&e)["coverage"]["admittedReposts"], count);
    }
}
