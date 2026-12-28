use super::note::{author, event_kind, parts};
use crate::{
    content::{
        decode_public,
        references::{self, Kind, coordinate, note_reference, tag, title},
    },
    engine::{Engine, protocol::Query, rows, thread::address_filter},
    store::Store,
};
use lava89_nips::address::Coordinate;
use lava89_protocol::NostrEntity;
use serde_json::{Value, json};

#[path = "profile_address.rs"]
mod profile_address;

#[cfg(test)]
#[path = "profile_address_hydration_test.rs"]
mod profile_hydration_tests;
#[cfg(test)]
#[path = "profile_address_test.rs"]
mod profile_tests;
#[cfg(test)]
#[path = "references_test.rs"]
mod tests;

pub(super) fn trim_card_tail(segments: &mut Vec<Value>) {
    while let Some(last) = segments.last_mut().filter(|last| last["k"] == "text") {
        let text = last["text"].as_str().unwrap_or_default();
        let trimmed = text.trim_end();
        if trimmed.is_empty() {
            segments.pop();
        } else {
            if trimmed.len() != text.len() {
                last["text"] = json!(trimmed);
            }
            break;
        }
    }
}

pub(in crate::engine) fn inline(store: Option<&Store>, bech32: &str, covered: bool) -> Value {
    let label = references::label(store, bech32, covered);
    let mut value = json!({"k":"ref","bech32":bech32,"text":label.text});
    if let Some(fallback) = label.fallback {
        value["fallback"] = json!(fallback);
    }
    value
}

/// A reference its author wrote without `nostr:`: the string itself, as a link and never a card.
pub(in crate::engine) fn written(text: &str) -> Value {
    json!({"k":"ref","bech32":text.to_ascii_lowercase(),"text":text,"written":true})
}

pub(in crate::engine) fn inline_note(
    store: Option<&Store>,
    id: &str,
    reference: Option<&str>,
) -> Value {
    inline(store, &note_reference(id, reference), false)
}

pub(super) fn event_quote(id: &str, row: &rows::Row, store: &Store) -> Value {
    match row {
        row if !crate::kinds::policy(row.kind).openable => {
            json!({"state":"missing","id":id})
        }
        row if row.hidden_reason.is_some() => {
            json!({"state":"muted","id":id,"reason":row.hidden_reason})
        }
        row => {
            let (segments, media, _) = parts(row, store, true);
            let mut quote = json!({"state":"ok","id":id,"author":author(&row.author),
                            "at":row.created_at.saturating_mul(1000),"segments":segments,"media":media});
            event_kind(&mut quote, row.kind);
            if let Some(warning) = &row.warning {
                quote["cw"] = json!(warning);
            }
            if let Some((next, reference)) = row.content.iter().find_map(|part| match part {
                rows::Segment::Quote { id, reference, .. } => Some((id, reference)),
                _ => None,
            }) {
                quote["nextId"] = json!(next);
                quote["nextRef"] = inline_note(Some(store), next, reference.as_deref());
            }
            quote
        }
    }
}
fn lookup_state(engine: &Engine, coordinate: Coordinate) -> Option<&'static str> {
    // An EOSE can arrive while the matching event is still being verified.
    if engine.network.verifying {
        return None;
    }
    let filter = address_filter(coordinate);
    let mut matched = false;
    let mut answered = false;
    for request in engine
        .network
        .requests
        .values()
        .filter(|r| r.page_filter == filter)
    {
        matched = true;
        answered |= request.eose;
        if !(request.eose || request.complete) {
            return None;
        }
    }
    matched.then_some(if answered { "missing" } else { "error" })
}

fn hydrate_napplet(quote: &Value, store: &Store) -> Option<Value> {
    if quote["address"]["kind"] != "napplet"
        || !matches!(
            quote["state"].as_str(),
            Some("loading" | "missing" | "error")
        )
    {
        return None;
    }
    let reference = quote["address"]["bech32"].as_str()?;
    let NostrEntity::Naddr(pointer) = decode_public(reference)? else {
        return None;
    };
    store.addressed_lease(&coordinate(&pointer)?)?;
    address_card(store, reference, false)
}

pub(super) fn settle_address(
    quote: &mut Value,
    engine: &Engine,
    account: Option<&str>,
    scope: Option<&Query>,
) -> bool {
    let place = quote.get("place").cloned();
    if let Some(profile) = profile_address::settle(quote, engine, account, scope) {
        *quote = profile;
        if let Some(place) = place {
            quote["place"] = place;
        }
        return true;
    }
    // A referenced manifest can arrive without changing the containing note's row.
    if let Some(card) = hydrate_napplet(quote, &engine.store) {
        *quote = card;
        if let Some(place) = &place {
            quote["place"] = place.clone();
        }
    }
    let Some(reference) = quote["address"]["bech32"].as_str() else {
        return false;
    };
    if quote["state"] == "loading" {
        if let Some(NostrEntity::Naddr(pointer)) = decode_public(reference)
            && let Some(coordinate) = coordinate(&pointer)
            && let Some(state) = lookup_state(engine, coordinate)
        {
            quote["state"] = json!(state);
        }
    } else if quote["state"] == "ok"
        && let Some(id) = quote["id"].as_str()
    {
        let state = if engine.store.verified_deleted(id) {
            "deleted"
        } else if engine.store.verified_expired(id) {
            "expired"
        } else if engine
            .store
            .get(id)
            .is_some_and(|event| super::visibility::nested_hidden(engine, account, &event))
        {
            "muted"
        } else {
            return true;
        };
        *quote = json!({"state":state,"id":id,"address":{
            "bech32":reference,"kind":quote["address"]["kind"]
        }});
        if let Some(place) = place {
            quote["place"] = place;
        }
    }
    true
}

pub(super) fn address_card(store: &Store, bech32: &str, covered: bool) -> Option<Value> {
    let NostrEntity::Naddr(pointer) = decode_public(bech32)? else {
        return None;
    };
    let kind = Kind::address(&pointer);
    if kind == Kind::Profile {
        return Some(profile_address::card(store, &pointer, bech32, covered));
    }
    let coordinate = coordinate(&pointer);
    let event = coordinate.as_ref().and_then(|c| store.addressed(c));
    let mut address = json!({"bech32":bech32, "kind":kind});
    let author = super::note::author(&rows::author(store, &pointer.pubkey));
    let Some(event) = event else {
        let state = if coordinate.is_some() {
            "loading"
        } else {
            "missing"
        };
        return Some(json!({"id":bech32,"state":state,"address":address,"author":author}));
    };
    if covered {
        return Some(json!({"id":event.id,"state":"muted","address":address}));
    }
    if kind == Kind::Napplet {
        let Ok(manifest) = crate::napplet::Manifest::from_verified(&event) else {
            return Some(json!({"id":event.id,"state":"missing","address":address}));
        };
        address["title"] = json!(manifest.title.as_deref().unwrap_or(&pointer.identifier));
        address["summary"] = json!(
            manifest
                .description
                .lines()
                .map(str::trim)
                .find(|line| !line.is_empty())
                .unwrap_or_default()
                .chars()
                .take(160)
                .collect::<String>()
        );
    } else {
        let title = title(&event);
        address["title"] = json!(if event.kind == 30023 {
            title.unwrap_or_default()
        } else {
            title.unwrap_or(&pointer.identifier)
        });
    }
    if event.kind == 30023 {
        address["summary"] = json!(tag(&event, "summary").unwrap_or_default());
        if let Some(url) = tag(&event, "image")
            .filter(|url| url.starts_with("https://") || url.starts_with("http://"))
        {
            address["image"] = json!(url);
        }
    }
    let mut quote = json!({"state":"ok","id":event.id,"address":address,"author":author,
        "at":event.created_at.saturating_mul(1000), "segments":[],"media":[]});
    if let Some(warning) = lava89_protocol::content_warning_reason(&event) {
        quote["cw"] = json!(warning);
    }
    Some(quote)
}
