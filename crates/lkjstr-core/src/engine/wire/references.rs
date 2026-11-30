use super::note::{author, event_kind, parts};
use crate::{
    content::{
        decode_public,
        references::{self, Kind, coordinate, note_reference, tag, title},
    },
    engine::{Engine, rows, thread::address_filter},
    store::Store,
};
use lkjstr_nips::address::Coordinate;
use lkjstr_protocol::NostrEntity;
use serde_json::{Value, json};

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

pub(super) fn settle_address(quote: &mut Value, engine: &Engine, account: Option<&str>) -> bool {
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
    }
    true
}

pub(super) fn address_card(store: &Store, bech32: &str, covered: bool) -> Option<Value> {
    let NostrEntity::Naddr(pointer) = decode_public(bech32)? else {
        return None;
    };
    let coordinate = coordinate(&pointer);
    let event = coordinate.as_ref().and_then(|c| store.addressed(c));
    let mut address = json!({"bech32":bech32, "kind":Kind::address(pointer.kind)});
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
    let title = title(&event);
    address["title"] = json!(if event.kind == 30023 {
        title.unwrap_or_default()
    } else {
        title.unwrap_or(&pointer.identifier)
    });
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
    if let Some(warning) = lkjstr_protocol::content_warning_reason(&event) {
        quote["cw"] = json!(warning);
    }
    Some(quote)
}
