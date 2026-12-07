use lava89_protocol::{
    FollowEntry, KIND_FOLLOW_LIST, KIND_TEXT_NOTE, dedupe_follow_entries,
    follow_entries_from_event, following_count, is_pubkey, normalize_relay_url,
};

#[test]
fn extracts_deduped_valid_follow_entries() {
    let alice = "a".repeat(64);
    let bob = "b".repeat(64);
    let event = event(
        KIND_FOLLOW_LIST,
        vec![
            tag(&["p", &alice, "relay.example", "Alice"]),
            tag(&["p", "bad", "wss://bad.example", "Bad"]),
            tag(&["p", &alice, "wss://later.example", "Later"]),
            tag(&["p", &bob, "https://relay.example/path//", ""]),
        ],
    );

    let entries = follow_entries_from_event(&event);

    assert_eq!(entries.len(), 2);
    assert_eq!(entries[0].pubkey, alice);
    assert_eq!(entries[0].relay.as_deref(), Some("wss://relay.example/"));
    assert_eq!(entries[0].petname.as_deref(), Some("Alice"));
    assert_eq!(
        entries[1].relay.as_deref(),
        Some("wss://relay.example/path")
    );
    assert_eq!(following_count(&event), 2);
}

#[test]
fn ignores_non_follow_list_events() {
    let other = event(KIND_TEXT_NOTE, vec![tag(&["p", &"a".repeat(64)])]);
    assert!(follow_entries_from_event(&other).is_empty());
    assert_eq!(following_count(&other), 0);
}

#[test]
fn generated_tag_sequences_match_ordered_uncached_reference() {
    let mut state = 100_u32;
    for length in [0, 1, 8, 37, 200, 2500] {
        let mut tags = Vec::new();
        let mut expected = Vec::<FollowEntry>::new();
        for i in 0..length {
            state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            let key = format!("{:064x}", state % 71 + 175);
            let key = match state % 7 {
                0 => key.to_uppercase(),
                1 => String::new(),
                2 => "invalid".into(),
                _ => key,
            };
            let name = if state.is_multiple_of(11) { "e" } else { "p" };
            let mut fields = tag(&[
                name,
                &key,
                &format!("relay{i}.test"),
                &format!(" Reader {i} "),
            ]);
            fields.truncate((state as usize >> 8) % 6);
            if fields.first().is_some_and(|kind| kind == "p")
                && let Some(person) = fields.get(1).filter(|p| is_pubkey(p))
                && !expected.iter().any(|e| &e.pubkey == person)
            {
                expected.push(FollowEntry {
                    pubkey: person.clone(),
                    relay: fields.get(2).and_then(|r| normalize_relay_url(r)),
                    petname: fields
                        .get(3)
                        .map(|n| n.trim().to_owned())
                        .filter(|n| !n.is_empty()),
                });
            }
            tags.push(fields);
        }
        let source = event(KIND_FOLLOW_LIST, tags);
        assert_eq!(follow_entries_from_event(&source), expected);
        assert_eq!(following_count(&source), expected.len());
    }
}

#[test]
fn deduping_edit_entries_keeps_first_metadata_and_input_keys() {
    let first = FollowEntry {
        pubkey: "unchecked".into(),
        petname: Some("first".into()),
        relay: None,
    };
    let other = FollowEntry {
        pubkey: "second".into(),
        ..first.clone()
    };
    let later = FollowEntry {
        petname: Some("later".into()),
        ..first.clone()
    };
    assert_eq!(
        dedupe_follow_entries(vec![first.clone(), other.clone(), later]),
        vec![first, other]
    );
}

fn event(kind: u64, tags: Vec<Vec<String>>) -> lava89_protocol::NostrEvent {
    lava89_protocol::NostrEvent {
        id: "1".repeat(64),
        pubkey: "2".repeat(64),
        created_at: 1,
        kind,
        tags,
        content: String::new(),
        sig: "3".repeat(128),
    }
}

fn tag(parts: &[&str]) -> Vec<String> {
    parts.iter().map(|part| (*part).to_owned()).collect()
}
