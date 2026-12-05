use super::super::{Output, Query, Session, actions::Publish, note, publish};
use crate::{
    engine::{Engine, protocol as p, rows},
    prefetch::collect_window_near,
};
use lava89_protocol::{
    AddressPointer, EventPointer, EventTemplate, NostrEvent, ProfilePointer, SecretKeyBytes,
    encode_naddr, encode_nevent, encode_note, encode_nprofile, encode_npub, finalize_event,
    generate_secret_key,
};
use serde_json::{Value, json};
use std::sync::Arc;

pub(super) const RELAY: &str = "wss://quote.test/";

pub(super) fn event(
    key: &SecretKeyBytes,
    kind: u64,
    at: u64,
    content: impl Into<String>,
    tags: Vec<Vec<String>>,
) -> NostrEvent {
    finalize_event(
        &EventTemplate {
            pubkey: None,
            kind,
            created_at: at,
            content: content.into(),
            tags,
        },
        key,
    )
    .unwrap_or_else(|_| unreachable!())
}

fn reference(key: &str, kind: u64, d: &str, relay: Option<&str>) -> String {
    encode_naddr(&AddressPointer {
        pubkey: key.into(),
        identifier: d.into(),
        kind,
        relays: relay.map(|url| vec![url.into()]),
    })
    .unwrap_or_else(|_| unreachable!())
}

pub(super) fn tag(key: &str, relay: Option<&str>) -> Vec<String> {
    let mut tag = vec!["q".into(), format!("0:{key}:")];
    tag.extend(relay.map(str::to_owned));
    tag
}

pub(super) fn project(engine: &Engine, parent: &NostrEvent) -> Value {
    note::note(
        &rows::row(&engine.store, parent, None, 0),
        &engine.store,
        None,
    )
}

#[test]
fn profile_quotes_deduplicate_by_coordinate_and_merge_the_tag_relay_hint() {
    let engine = Engine::new();
    let key = generate_secret_key();
    let profile = event(&key, 0, 1, "{}", vec![]);
    let address = reference(&profile.pubkey, 0, "", Some("wss://inline.test/"));
    for (content, tags, placed) in [
        (format!("nostr:{address}"), vec![], true),
        (
            format!("See nostr:{address} here"),
            vec![tag(&profile.pubkey, Some(RELAY))],
            true,
        ),
        ("Tag only".into(), vec![tag(&profile.pubkey, None)], false),
        (
            "Tag with an empty relay".into(),
            vec![tag(&profile.pubkey, Some(""))],
            false,
        ),
    ] {
        let parent = event(&key, 1, 2, content, tags);
        let row = project(&engine, &parent);
        let quotes = row["quotes"].as_array().unwrap_or_else(|| unreachable!());
        assert_eq!(quotes.len(), 1);
        assert_eq!(quotes[0]["address"]["kind"], "profile");
        assert_eq!(quotes[0]["state"], "loading");
        assert_eq!(quotes[0].get("place").is_some(), placed);
        let slot = quotes[0]["address"]["coordinate"]
            .as_str()
            .unwrap_or_default()
            .to_owned();
        let expected = if placed {
            if parent.tags.is_empty() {
                vec!["wss://inline.test/"]
            } else {
                vec!["wss://inline.test/", RELAY]
            }
        } else {
            vec![]
        };
        let rows = [Arc::new(parent)];
        assert!(
            collect_window_near(&rows, &engine.store, Some(&[]), |_| true)
                .addresses
                .is_empty()
        );
        let prefetch = collect_window_near(&rows, &engine.store, Some(&[slot]), |_| true);
        assert!(prefetch.notes.is_empty());
        assert_eq!(prefetch.addresses.len(), 1);
        assert_eq!(prefetch.addresses[0].1, expected);
    }
}

#[test]
fn article_generic_event_and_person_reference_policies_stay_independent() {
    let mut engine = Engine::new();
    let key = generate_secret_key();
    let target = event(&key, 1, 1, "Event target", vec![]);
    let person = ProfilePointer {
        pubkey: target.pubkey.clone(),
        relays: None,
    };
    for event_ref in [
        encode_note(&target.id),
        encode_nevent(&EventPointer {
            id: target.id.clone(),
            author: None,
            kind: None,
            relays: None,
        }),
    ] {
        let e = event_ref.unwrap_or_else(|_| unreachable!());
        let npub = encode_npub(&person.pubkey).unwrap_or_else(|_| unreachable!());
        let nprofile = encode_nprofile(&person).unwrap_or_else(|_| unreachable!());
        let article = reference(&target.pubkey, 30023, "walk", None);
        let item = reference(&target.pubkey, 3, "", None);
        let invalid_profile = reference(&target.pubkey, 0, "extra", None);
        engine.store.insert(target.clone(), None);
        let row = project(
            &engine,
            &event(
                &key,
                1,
                2,
                format!(
                    "nostr:{npub} nostr:{nprofile}\nnostr:{e}\nnostr:{article}\nnostr:{item}\nnostr:{invalid_profile}"
                ),
                vec![],
            ),
        );
        assert_eq!(
            row["segments"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|s| s["k"] == "mention")
                .count(),
            2
        );
        assert_eq!(row["quotes"][0]["id"], target.id);
        assert_eq!(row["quotes"][1]["address"]["kind"], "article");
        assert_eq!(row["quotes"][2]["address"]["kind"], "item");
        assert_eq!(row["quotes"][3]["address"]["kind"], "item");
    }
}

#[test]
fn profile_address_link_resolves_to_the_person_and_carries_relay_hints() {
    let profile = event(&generate_secret_key(), 0, 1, "{}", vec![]);
    let addr = reference(&profile.pubkey, 0, "", Some(RELAY));
    let output = Session::check_link("link".into(), "a", &addr);
    assert!(
        matches!(output, Output::Result { ok: true, id: Some(id), .. }
        if id == format!("0:{}:", profile.pubkey))
    );
    let query = Query {
        source: "profile".into(),
        reference: Some(addr),
        ..Default::default()
    }
    .convert()
    .unwrap_or_else(|| unreachable!());
    assert_eq!(query.target.as_deref(), Some(profile.pubkey.as_str()));
    assert_eq!(query.filters.relay_hints, [RELAY]);
}

#[test]
fn prepares_a_profile_coordinate_tag_from_typed_or_explicit_quotes() {
    let engine = Engine::new();
    let profile = event(&generate_secret_key(), 0, 1, "{}", vec![]);
    let addr = reference(&profile.pubkey, 0, "", Some(RELAY));
    for draft in [
        json!({"text":format!("nostr:{addr}\nnostr:{addr}")}),
        json!({"text":"See this profile", "quote":addr}),
    ] {
        let what: Publish = serde_json::from_value(json!({"k":"note","draft":draft}))
            .unwrap_or_else(|_| unreachable!());
        let Ok(p::Action::Publish { content, tags, .. }) =
            publish::publish(what, &engine, &profile.pubkey)
        else {
            unreachable!();
        };
        assert!(content.contains(&addr));
        assert_eq!(tags, vec![tag(&profile.pubkey, Some(RELAY))]);
    }
}
