use super::{address_card, inline};
use crate::{
    engine::{
        Engine,
        network::Effect,
        protocol::{Input, Query, Source},
        rows,
        settings::PrivateLists,
    },
    store::Store,
};
use lava89_protocol::{
    AddressPointer, EventPointer, EventTemplate, Nip19Error, NostrEvent, SecretKeyBytes,
    encode_naddr, encode_nevent, encode_note, finalize_event, generate_secret_key,
};
use serde_json::json;
use std::sync::Arc;

type TestResult = Result<(), Nip19Error>;

/// The reference itself, shortened: what a label says before its author is known.
fn short(bech32: &str) -> String {
    format!("{}…{}", &bech32[..12], &bech32[bech32.len() - 4..])
}

fn event(key: &SecretKeyBytes, kind: u64, content: &str, tags: &[&[&str]]) -> NostrEvent {
    finalize_event(
        &EventTemplate {
            pubkey: None,
            created_at: 3,
            kind,
            content: content.into(),
            tags: tags
                .iter()
                .map(|tag| tag.iter().map(|v| (*v).into()).collect())
                .collect(),
        },
        key,
    )
    .unwrap_or_else(|_| unreachable!())
}

#[test]
fn visible_addresses_dial_cold_hints_and_release_the_read_on_close() -> TestResult {
    let mut engine = Engine::new();
    let live = "wss://reader.test/";
    let hint = "wss://pointer.test/";
    let key = generate_secret_key();
    let article = event(&key, 30023, "article", &[&["d", "walk"]]);
    let address = encode_naddr(&AddressPointer {
        identifier: "walk".into(),
        pubkey: article.pubkey,
        kind: 30023,
        relays: Some(vec![hint.into()]),
    })?;
    engine.store.insert(
        event(&key, 1, &format!("Address nostr:{address}"), &[]),
        None,
    );
    engine.input(
        Input::Configure {
            relays: vec![live.into()],
        },
        3000,
    );
    engine.input(
        Input::Open {
            sub: "global".into(),
            query: Query::default(),
        },
        3001,
    );
    engine.network.tick(3002);
    let effects = engine.network.drain_effects();
    assert!(
        effects
            .iter()
            .any(|effect| matches!(effect, Effect::Connect(url) if url == hint))
    );
    assert!(
        engine
            .network
            .requests
            .values()
            .any(|request| request.relay == live && request.page_filter.tags.contains_key("d"))
    );
    engine.input(
        Input::Close {
            sub: "global".into(),
        },
        3003,
    );
    assert!(
        !engine
            .network
            .requests
            .values()
            .any(|request| request.relay == hint && !request.members.is_empty())
    );
    Ok(())
}

#[test]
fn inline_reference_labels_use_the_title_then_known_author_then_short_id() -> TestResult {
    let mut store = Store::new(32);
    let key = generate_secret_key();
    let quoted = event(&key, 1, "quote", &[]);
    let article = event(
        &key,
        30023,
        "article",
        &[&["d", "walk"], &["title", "A walk"]],
    );
    let address = encode_naddr(&AddressPointer {
        identifier: "walk".into(),
        pubkey: quoted.pubkey.clone(),
        kind: 30023,
        relays: None,
    })?;
    let nevent = encode_nevent(&EventPointer {
        id: quoted.id.clone(),
        author: Some(quoted.pubkey.clone()),
        kind: Some(1),
        relays: None,
    })?;
    let note = encode_note(&quoted.id)?;
    assert_eq!(
        inline(Some(&store), &address, false),
        json!({
            "k":"ref","bech32":address,"text":short(&address),"fallback":{"kind":"article"}
        })
    );
    assert_eq!(inline(Some(&store), &note, false)["text"], short(&note));
    store.insert(event(&key, 0, r#"{"display_name":"Mina"}"#, &[]), None);
    assert_eq!(inline(Some(&store), &nevent, false)["text"], short(&nevent));
    assert_eq!(inline(Some(&store), &address, false)["text"], "Mina: …");
    assert_eq!(
        address_card(&store, &address, false).unwrap_or_default()["state"],
        "loading"
    );
    store.insert(quoted, None);
    store.insert(article, None);
    assert_eq!(inline(Some(&store), &nevent, false)["text"], "Mina: …");
    assert_eq!(inline(Some(&store), &note, false)["text"], "Mina: …");
    assert_eq!(
        inline(Some(&store), &address, false),
        json!({
            "k":"ref","bech32":address,"text":"A walk"
        })
    );
    assert_eq!(inline(Some(&store), &address, true)["text"], "Mina: …");
    let card = address_card(&store, &address, false).unwrap_or_default();
    assert_eq!(card["address"]["title"], "A walk");
    assert_eq!(card["author"]["name"], "Mina");
    Ok(())
}

#[test]
fn a_scoped_mute_covers_address_content_and_keeps_quote_order() -> TestResult {
    let mut store = Store::new(32);
    let author = generate_secret_key();
    let viewer = generate_secret_key();
    let target = event(&author, 30030, "", &[&["d", "coast"], &["name", "Coast"]]);
    let address = encode_naddr(&AddressPointer {
        identifier: "coast".into(),
        pubkey: target.pubkey.clone(),
        kind: 30030,
        relays: Some(vec!["wss://pointer.test/".into()]),
    })?;
    let quote = event(&viewer, 1, "parent quote", &[]);
    let note = event(
        &viewer,
        1,
        &format!(
            "A sentence\nnostr:{} nostr:{address} ",
            encode_note(&quote.id)?
        ),
        &[],
    );
    let mutes = event(&viewer, 10000, "", &[&["p", &target.pubkey]]);
    let scope = Query {
        source: Source::TheirHome,
        target: Some(mutes.pubkey.clone()),
        ..Default::default()
    };
    let note = Arc::new(note);
    let wants = crate::prefetch::collect_window(std::slice::from_ref(&note), &store);
    assert_eq!(wants.addresses.len(), 1);
    assert_eq!(wants.addresses[0].0.identifier, "coast");
    assert_eq!(wants.addresses[0].1, ["wss://pointer.test/"]);
    let quote_id = quote.id.clone();
    store.insert(target, None);
    store.insert(quote, None);
    store.insert(mutes, None);
    assert!(
        crate::prefetch::collect_window(std::slice::from_ref(&note), &store)
            .addresses
            .is_empty()
    );
    let row = rows::row_with_query(&store, &note, &scope, 0, &PrivateLists::default());
    let wire = super::super::note::note(&row, &store, None);
    assert_eq!(wire["segments"], json!([{"k":"text","text":"A sentence"}]));
    assert_eq!(wire["quotes"][0]["id"], quote_id);
    assert_eq!(wire["quotes"][1]["state"], "muted");
    assert!(wire["quotes"][1]["address"]["title"].is_null());
    assert!(wire["quotes"][1]["author"].is_null());
    Ok(())
}

#[test]
fn a_verified_napplet_address_projects_the_name_author_and_first_description_line() -> TestResult {
    let mut engine = Engine::new();
    let store = &mut engine.store;
    let key = generate_secret_key();
    let hash = "e".repeat(64);
    let lamp = event(
        &key,
        35129,
        "\n The lamp animates. \n Another line.",
        &[&["d", "lamp"], &["title", "Lamp"], &["x", &hash]],
    );
    let address = encode_naddr(&AddressPointer {
        kind: 35129,
        pubkey: lamp.pubkey.clone(),
        identifier: "lamp".into(),
        relays: None,
    })?;
    let mut pending = address_card(store, &address, false).unwrap_or_default();
    assert_eq!(pending["state"], "loading");
    assert_eq!(pending["address"]["kind"], "napplet");
    store.insert(event(&key, 0, r#"{"display_name":"Mina"}"#, &[]), None);
    store.insert(lamp, Some("wss://napplet.test/"));
    let card = address_card(store, &address, false).unwrap_or_default();
    assert_eq!(card["state"], "ok");
    assert_eq!(
        card["address"],
        json!({
            "bech32":address, "kind":"napplet", "title":"Lamp", "summary":"The lamp animates."
        })
    );
    assert_eq!(card["author"]["name"], "Mina");
    assert!(
        address_card(store, &address, true).unwrap_or_default()["address"]["summary"].is_null()
    );
    assert!(super::settle_address(&mut pending, &engine, None, None));
    assert_eq!(pending, card);
    Ok(())
}
