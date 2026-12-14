#![allow(clippy::unwrap_used)]
use super::*;

const ISSUER: &str = "1111111111111111111111111111111111111111111111111111111111111111";
const OTHER: &str = "2222222222222222222222222222222222222222222222222222222222222222";
const HOLDER: &str = "3333333333333333333333333333333333333333333333333333333333333333";
const AWARD: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

fn event(pubkey: &str, kind: u64, tags: &[&[&str]]) -> NostrEvent {
    NostrEvent {
        id: AWARD.into(),
        pubkey: pubkey.into(),
        created_at: 10,
        kind,
        tags: tags
            .iter()
            .map(|t| t.iter().map(|s| (*s).to_owned()).collect())
            .collect(),
        content: String::new(),
        sig: String::new(),
    }
}
fn address(pubkey: &str, d: &str) -> String {
    format!("30009:{pubkey}:{d}")
}

#[test]
fn definitions_read_their_fields_and_refuse_unsafe_links() {
    let def = definition(&event(
        ISSUER,
        30009,
        &[
            &["d", "bravery"],
            &["name", "  Medal of Bravery "],
            &["description", "Awarded to users demonstrating bravery"],
            &[
                "image",
                "https://nostr.academy/awards/bravery.png",
                "1024x1024",
            ],
            &["thumb", "javascript:alert(1)", "256x256"],
        ],
    ))
    .unwrap();
    assert_eq!(def.address, address(ISSUER, "bravery"));
    assert_eq!(def.name.as_deref(), Some("Medal of Bravery"));
    assert_eq!(
        def.thumb.as_deref(),
        Some("https://nostr.academy/awards/bravery.png")
    );
    let bare = definition(&event(
        ISSUER,
        30009,
        &[&["d", "x"], &["image", "http://a.test/x.png"]],
    ))
    .unwrap();
    assert_eq!((bare.name, bare.image, bare.thumb), (None, None, None));
    assert!(definition(&event(ISSUER, 30009, &[&["d", ""]])).is_none());
    assert!(definition(&event(ISSUER, 30009, &[&["name", "no d"]])).is_none());
    assert!(definition(&event(ISSUER, 30008, &[&["d", "x"]])).is_none());
    assert!(definition(&event("ABC", 30009, &[&["d", "x"]])).is_none());
}

#[test]
fn the_thumbnail_is_the_smallest_one_large_enough() {
    let tags: &[&[&str]] = &[
        &["d", "x"],
        &["image", "https://a.test/full.png", "1024x1024"],
        &["thumb", "https://a.test/16.png", "16x16"],
        &["thumb", "https://a.test/512.png", "512x512"],
        &["thumb", "https://a.test/256.png", "256x256"],
        &["thumb", "https://a.test/64.png", "64x64"],
    ];
    let e = event(ISSUER, 30009, tags);
    assert_eq!(thumb(&e, 128).as_deref(), Some("https://a.test/256.png"));
    assert_eq!(thumb(&e, 16).as_deref(), Some("https://a.test/16.png"));
    // Every sized thumbnail too small: the full image beats a blurry one.
    assert_eq!(thumb(&e, 600).as_deref(), Some("https://a.test/full.png"));
    let small = event(
        ISSUER,
        30009,
        &[&["thumb", "https://a.test/32.png", "32x32"]],
    );
    assert_eq!(thumb(&small, 128).as_deref(), Some("https://a.test/32.png"));
    let plain = event(
        ISSUER,
        30009,
        &[
            &["thumb", "https://a.test/t.png"],
            &["image", "https://a.test/i.png"],
        ],
    );
    assert_eq!(thumb(&plain, 128).as_deref(), Some("https://a.test/t.png"));
    assert_eq!(thumb(&event(ISSUER, 30009, &[]), 128), None);
}

#[test]
fn only_the_issuer_awards_its_badge() {
    let a = address(ISSUER, "bravery");
    let good = event(
        ISSUER,
        8,
        &[&["a", &a], &["p", HOLDER], &["p", OTHER], &["p", HOLDER]],
    );
    assert_eq!(award_address(&good), Some(a.as_str()));
    assert_eq!(recipients(&good), vec![HOLDER, OTHER]);
    assert!(awards(&good, HOLDER));
    // Signed by someone else: a spoofed award of ISSUER's badge.
    let spoof = event(OTHER, 8, &[&["a", &a], &["p", HOLDER]]);
    assert_eq!(award_address(&spoof), None);
    assert!(!awards(&spoof, HOLDER));
    let two = event(
        ISSUER,
        8,
        &[
            &["a", &a],
            &["a", &address(ISSUER, "other")],
            &["p", HOLDER],
        ],
    );
    assert_eq!(award_address(&two), None);
    let wrong_kind = event(
        ISSUER,
        8,
        &[&["a", &format!("30008:{ISSUER}:x")], &["p", HOLDER]],
    );
    assert_eq!(award_address(&wrong_kind), None);
    assert!(!awards(&good, "not-a-key"));
    assert!(!awards(
        &event(ISSUER, 1, &[&["a", &a], &["p", HOLDER]]),
        HOLDER
    ));
}

#[test]
fn authority_reads_every_tag_of_an_award() {
    let a = address(ISSUER, "brave");
    let filler: Vec<Vec<String>> = (0..MAX_TAGS)
        .map(|i| vec!["t".into(), format!("{i}")])
        .collect();
    let with = |head: &[&[&str]], tail: &[&[&str]]| {
        let mut e = event(ISSUER, 8, head);
        e.tags.extend(
            filler
                .iter()
                .take(MAX_TAGS - head.len() - tail.len())
                .cloned(),
        );
        e.tags.extend(event(ISSUER, 8, tail).tags);
        e
    };
    // Exactly MAX_TAGS tags, a conflicting address in the last one: no badge.
    let late = with(
        &[&["a", &a], &["p", HOLDER]],
        &[&["a", &address(ISSUER, "other")]],
    );
    assert_eq!(late.tags.len(), MAX_TAGS);
    assert_eq!(award_address(&late), None);
    // The same address again at the end is still one badge.
    let again = with(&[&["a", &a], &["p", HOLDER]], &[&["a", &a]]);
    assert_eq!(award_address(&again), Some(a.as_str()));
    // One tag past what is read: refused whole, whatever the prefix says.
    let mut over = again.clone();
    over.tags.push(vec!["t".into(), "x".into()]);
    assert_eq!(award_address(&over), None);
    assert!(!awards(&over, HOLDER));
    // A second `a` without a value, or an empty one, is malformed, not skipped.
    for second in [&["a"][..], &["a", ""][..]] {
        let bad = event(ISSUER, 8, &[&["a", &a], second, &["p", HOLDER]]);
        assert_eq!(award_address(&bad), None, "{second:?}");
    }
}

#[test]
fn profile_pairs_keep_order_and_ignore_loose_tags() {
    let first = address(ISSUER, "bravery");
    let second = address(OTHER, "honor");
    let other_award = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    let list = event(
        HOLDER,
        10008,
        &[
            &["e", other_award],
            &["a", &address(ISSUER, "lonely")],
            &["a", &first],
            &["e", AWARD, "wss://nostr.academy"],
            &["a", &second],
            &["e", other_award],
            &["a", &first],
            &["e", other_award],
            &["a", &second],
            &["e", "not-an-id"],
        ],
    );
    let got = pairs(&list);
    assert_eq!(
        got,
        vec![
            Pair {
                address: first.clone(),
                award: AWARD.into(),
                relay: Some("wss://nostr.academy".into())
            },
            Pair {
                address: second,
                award: other_award.into(),
                relay: None
            },
        ]
    );
    let legacy = event(
        HOLDER,
        30008,
        &[&["d", "profile_badges"], &["a", &first], &["e", AWARD]],
    );
    assert_eq!(pairs(&legacy).len(), 1);
    let some_set = event(
        HOLDER,
        30008,
        &[&["d", "favourites"], &["a", &first], &["e", AWARD]],
    );
    assert!(pairs(&some_set).is_empty());
}
