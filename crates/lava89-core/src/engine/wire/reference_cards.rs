//! Resolved targets for inline references: a `ref` segment gains a `quote` (the shape of a row's quote) when
//! its note or address can be shown as a post card. Reads only the store and the finite lookups the row
//! already started; it asks no relay for anything new.
use super::{references, reply_parent};
use crate::{
    content::decode_public, engine::Engine, engine::protocol::Query, engine::rows, store::Store,
};
use lava89_protocol::NostrEntity;
use serde_json::{Value, json};

/// Reference segments of one row that carry a resolved target; the rest keep their label.
pub(super) const MAX_PER_ROW: usize = 12;

fn note_card(e: &Engine, id: &str, account: Option<&str>, scope: Option<&Query>) -> Value {
    let state = reply_parent::project(e, id, account, scope, false);
    let event = e.store.get(id).filter(|_| state["state"] == "ok");
    let Some(event) = event else {
        return json!({"id":id,"state":state["state"]});
    };
    // Depth two draws no nested quote bodies: a card holds one post.
    let model = rows::row_with_lists(&e.store, &event, account, 2, &e.private_lists);
    references::event_quote(id, &model, &e.store)
}

fn card(e: &Engine, bech32: &str, account: Option<&str>, scope: Option<&Query>) -> Option<Value> {
    match decode_public(bech32)? {
        NostrEntity::Note(id) => Some(note_card(e, &id, account, scope)),
        NostrEntity::Nevent(pointer) => Some(note_card(e, &pointer.id, account, scope)),
        NostrEntity::Naddr(_) => {
            let mut quote = references::address_card(&e.store, bech32, false)?;
            references::settle_address(&mut quote, e, account);
            Some(quote)
        }
        _ => None,
    }
}

fn walk(value: &mut Value, left: &mut usize, give: &mut dyn FnMut(&str) -> Option<Value>) {
    match value {
        Value::Array(list) => list.iter_mut().for_each(|v| walk(v, left, give)),
        Value::Object(fields) if fields.get("k").is_some_and(|k| k == "ref") => {
            let Some(bech32) = fields
                .get("bech32")
                .and_then(Value::as_str)
                .map(str::to_owned)
            else {
                return;
            };
            if *left == 0 {
                fields.remove("quote");
            } else if let Some(card) = give(&bech32) {
                *left -= 1;
                fields.insert("quote".into(), card);
            } else {
                fields.remove("quote");
            }
        }
        Value::Object(fields) => fields.values_mut().for_each(|v| walk(v, left, give)),
        _ => {}
    }
}

/// Attach resolved targets to the references this row itself draws: its text, its article, a profile's about
/// text and the tail reference of each quote. Nested notes are settled on their own.
pub(super) fn attach(row: &mut Value, e: &Engine, account: Option<&str>, scope: Option<&Query>) {
    let mut left = MAX_PER_ROW;
    let mut give = |bech32: &str| card(e, bech32, account, scope);
    for key in ["segments", "article", "about"] {
        if let Some(part) = row.get_mut(key) {
            walk(part, &mut left, &mut give);
        }
    }
    if let Some(quotes) = row.get_mut("quotes").and_then(Value::as_array_mut) {
        for quote in quotes {
            if let Some(next) = quote.get_mut("nextRef") {
                walk(next, &mut left, &mut give);
            }
        }
    }
}

/// Does the reference at `at` stand alone on its line? Then only its card is drawn; inside a sentence it also
/// stays as a short link where it was written. Text segments are the only ones that hold line breaks.
pub(super) fn standalone(content: &[rows::Segment], at: usize) -> bool {
    let breaks = |text: &str, before: bool| {
        let edge = if before {
            text.trim_end_matches([' ', '\t'])
        } else {
            text.trim_start_matches([' ', '\t'])
        };
        edge.is_empty()
            || if before {
                edge.ends_with('\n')
            } else {
                edge.starts_with('\n')
            }
    };
    let before = at
        .checked_sub(1)
        .and_then(|i| content.get(i))
        .is_none_or(|s| !matches!(s, rows::Segment::Text { text } if !breaks(text, true)));
    let after = content
        .get(at + 1)
        .is_none_or(|s| !matches!(s, rows::Segment::Text { text } if !breaks(text, false)));
    before && after
}
/// A quote of the row: its card, its short link when written inside a sentence, and its place when written in the
/// text at all (a q tag alone or a repost's target has none).
pub(super) fn text_quote(
    segments: &mut Vec<Value>,
    row: &rows::Row,
    at: usize,
    store: &Store,
) -> Value {
    let Some(rows::Segment::Quote {
        id,
        row: target,
        reference,
        ..
    }) = row.content.get(at)
    else {
        return Value::Null;
    };
    let quote = target.as_ref().map_or_else(
        || json!({"state":"loading","id":id}),
        |target| super::references::event_quote(id, target, store),
    );
    inline_mark(segments, &row.content, at, store);
    placed(quote, reference.as_ref().map(|_| segments.len()))
}

/// A reference inside a sentence also reads where it was written, as a short link; its card follows the text.
fn inline_mark(segments: &mut Vec<Value>, content: &[rows::Segment], at: usize, store: &Store) {
    // Only a reference written in the text has a sentence to stay in; a q tag alone or a repost's target has none.
    if let Some(rows::Segment::Quote {
        id,
        reference: reference @ Some(_),
        ..
    }) = content.get(at)
        && !super::reference_cards::standalone(content, at)
    {
        segments.push(super::references::inline_note(
            Some(store),
            id,
            reference.as_deref(),
        ));
    }
}

/// `place`: the index in the row's segments before which the card stands in the reading order; the interface
/// moves a card written inside a sentence to the end of that line (docs/design.md, Embedded posts).
pub(super) fn placed(mut quote: Value, place: Option<usize>) -> Value {
    if let Some(place) = place {
        quote["place"] = json!(place);
    }
    quote
}

/// A tail trimmed after the last card leaves no index past the end.
pub(super) fn clamp_places(quotes: &mut [Value], len: usize) {
    for quote in quotes {
        if quote["place"].as_u64().is_some_and(|at| at > len as u64) {
            quote["place"] = json!(len);
        }
    }
}

#[cfg(test)]
#[path = "reference_cards_test.rs"]
mod tests;
