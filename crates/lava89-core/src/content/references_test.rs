use super::{Segment, segments};
use lava89_protocol::{
    AddressPointer, EventPointer, Nip19Error, ProfilePointer, encode_naddr, encode_nevent,
    encode_note, encode_nprofile, encode_npub, encode_nsec,
};

type TestResult = Result<(), Nip19Error>;
const PUBKEY: &str = "79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798";

#[test]
fn public_bare_tokens_match_uri_tokens_at_reading_boundaries() -> TestResult {
    let id = "ab".repeat(32);
    let nevent = encode_nevent(&EventPointer {
        id: id.clone(),
        relays: Some(vec!["wss://relay.test/".into()]),
        author: Some(PUBKEY.into()),
        kind: Some(1),
    })?;
    let npub = encode_npub(PUBKEY)?;
    let nprofile = encode_nprofile(&ProfilePointer {
        pubkey: PUBKEY.into(),
        relays: None,
    })?;
    let note = encode_note(&id)?;
    let naddr = encode_naddr(&AddressPointer {
        identifier: "reading".into(),
        pubkey: PUBKEY.into(),
        kind: 30023,
        relays: None,
    })?;
    for token in [&nevent, &note, &npub, &nprofile, &naddr] {
        let mut uri = segments(&format!("nostr:{token}"), &[]);
        assert_eq!(uri.len(), 1);
        assert!(!matches!(uri[0], Segment::Text(_)));
        if !token.starts_with("np") {
            // Only the URI is a quote; the bare string stays what its author wrote (owner Post 434032).
            assert!(matches!(uri[0], Segment::Quote { .. } | Segment::Ref(_)));
            uri = vec![Segment::Written(token.clone())];
        }
        assert_eq!(segments(token, &[]), uri);
        for (open, close) in [
            ("前", "後"),
            ("（", "）"),
            ("「", "」"),
            ("[", "]"),
            ("(", ")"),
            (" ", "!?"),
        ] {
            assert_eq!(
                segments(&format!("{open}{token}{close}"), &[]),
                vec![
                    Segment::Text(open.into()),
                    uri[0].clone(),
                    Segment::Text(close.into())
                ]
            );
        }
        assert_eq!(
            segments(&format!("x{token}"), &[]),
            vec![Segment::Text(format!("x{token}"))]
        );
    }
    for person in [npub, nprofile] {
        assert_eq!(
            segments(&format!("@{person}"), &[]),
            vec![Segment::Mention(PUBKEY.into())]
        );
    }
    let invalid = format!("{note}q");
    let secret = encode_nsec(&"11".repeat(32))?;
    for text in [
        invalid.clone(),
        format!("nostr:{invalid}"),
        secret.clone(),
        format!("nostr:{secret}"),
    ] {
        assert!(matches!(segments(&text, &[]).as_slice(), [Segment::Text(s)] if s == &text));
    }
    assert_eq!(
        segments(&format!("https://relay.test/a/{nevent}?share=1"), &[]),
        segments(&format!("nostr:{nevent}"), &[])
    );
    let query_only = format!("https://relay.test/a?ref={nevent}");
    assert_eq!(segments(&query_only, &[]), vec![Segment::Link(query_only)]);
    Ok(())
}
