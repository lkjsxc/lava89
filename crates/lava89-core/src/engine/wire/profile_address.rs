//! Kind-0 address quotes use the signed metadata index and the current reader's mutes.
use crate::{
    content::references::profile_pointer,
    engine::{
        Engine,
        protocol::{Query, Source},
        settings::list_has,
        visibility::Reason,
    },
    store::Store,
};
use lava89_nips::address::Coordinate;
use lava89_protocol::{AddressPointer, encode_npub};
use serde_json::{Value, json};

pub(super) fn card(store: &Store, pointer: &AddressPointer, bech32: &str, covered: bool) -> Value {
    let pubkey = &pointer.pubkey;
    let coordinate = format!("0:{pubkey}:");
    let mut address = json!({"bech32":bech32,"kind":"profile","coordinate":coordinate});
    if covered {
        return json!({"id":coordinate,"state":"muted","address":address});
    }
    let mut author = json!({
        "pubkey":pubkey,"npub":encode_npub(pubkey).unwrap_or_else(|_| pubkey.clone()),"name":pubkey
    });
    let Some((event, profile)) = store
        .replaceable_lease(pubkey, 0)
        .zip(store.profile(pubkey).filter(|profile| profile.valid))
    else {
        return json!({"id":coordinate,"state":"loading","address":address,"author":author});
    };
    let id = event.id_hex();
    author["profileId"] = json!(id);
    author["name"] = json!(profile.label().unwrap_or(pubkey));
    author["verified"] = json!(store.nip05_verified(pubkey));
    if !profile.picture.is_empty() {
        author["picture"] = json!(profile.picture);
    }
    if !profile.nip05.is_empty() {
        author["nip05"] = json!(profile.nip05.strip_prefix("_@").unwrap_or(&profile.nip05));
    }
    if !profile.name.is_empty() {
        address["handle"] = json!(profile.name);
    }
    if !profile.about.is_empty() {
        address["summary"] = json!(profile.about.chars().take(160).collect::<String>());
    }
    let mut quote = json!({"id":id,"state":"ok","address":address,"author":author,
        "at":event.order.0.saturating_mul(1000),"segments":[],"media":[]});
    if let Some(warning) = event.tags.iter().find(|tag| {
        tag.first()
            .is_some_and(|key| key.matches("content-warning"))
    }) {
        quote["cw"] = json!(
            warning
                .get(1)
                .map(|value| value.text())
                .unwrap_or_default()
                .trim()
        );
    }
    quote
}

pub(super) fn settle(
    previous: &Value,
    engine: &Engine,
    account: Option<&str>,
    scope: Option<&Query>,
) -> Option<Value> {
    if previous["address"]["kind"] != "profile" {
        return None;
    }
    let bech32 = previous["address"]["bech32"].as_str()?;
    let pointer = profile_pointer(bech32)?;
    let pubkey = &pointer.pubkey;
    let reason = if list_has(
        &engine.store,
        &engine.private_lists,
        account,
        10000,
        "p",
        pubkey,
    ) {
        Some(Reason::MutedPerson)
    } else if scope
        .filter(|q| q.source == Source::TheirHome)
        .and_then(|q| q.target.as_deref())
        .and_then(|key| engine.store.replaceable_lease(key, 10000))
        .is_some_and(|list| list.tag_values("p").any(|value| value == pubkey.as_str()))
    {
        Some(Reason::TheirMutedPerson)
    } else {
        None
    };
    if let Some(reason) = reason {
        let coordinate = format!("0:{pubkey}:");
        return Some(json!({"id":coordinate,"state":"muted","reason":reason,
            "address":{"bech32":bech32,"kind":"profile","coordinate":coordinate}}));
    }
    let mut quote = card(&engine.store, &pointer, bech32, false);
    if quote["state"] == "loading" {
        if let Some(id) = previous["id"].as_str() {
            let state = if engine.store.verified_deleted(id) {
                Some("deleted")
            } else if engine.store.verified_expired(id) {
                Some("expired")
            } else {
                None
            };
            if let Some(state) = state {
                return Some(json!({"id":id,"state":state,"address":quote["address"]}));
            }
        }
        let coordinate = Coordinate {
            kind: 0,
            pubkey: pubkey.clone(),
            identifier: String::new(),
        };
        if let Some(state) = super::lookup_state(engine, coordinate) {
            quote["state"] = json!(state);
        }
    }
    Some(quote)
}
