//! Bounded reference collection shared by visible feeds and threads.
use crate::content::{
    Segment, decode_public, has_reference_prefix,
    references::{coordinate, profile_quotes},
    segments,
};
use crate::engine::reference_hints;
use crate::store::{Event, Store};
use lava89_nips::address::Coordinate;
use lava89_protocol::{EventReferenceKind, NostrEntity, event_references, tags::tag_values};

#[derive(Default, Clone, PartialEq, Eq)]
pub struct Prefetch {
    pub people: Vec<String>,
    pub notes: Vec<String>,
    /// At most 32 missing coordinates, with up to 8 distinct relay hints each.
    pub addresses: Vec<(Coordinate, Vec<String>)>,
    /// At most 32 missing quoted posts, with up to 4 relays each: those the quote names, then its author's.
    pub hints: Vec<(String, Vec<String>)>,
    pub deletions: Vec<String>,
    pub deletion_relays: Vec<String>,
}

fn push(items: &mut Vec<String>, item: String, cap: usize) {
    if items.len() < cap && !items.contains(&item) {
        items.push(item);
    }
}

/// Profiles/references for 60 rows; deletion watches for all 600 renderable rows.
/// At most 120 missing IDs, 32 addresses, 120 people and 720 deletion watches.
pub fn collect(rows: &[Event], store: &Store) -> Prefetch {
    collect_bounded(rows, store, 60, None, |_| true)
}

/// Engine windows use bounded query slices; output retains the 120-target cap.
pub fn collect_window(rows: &[Event], store: &Store) -> Prefetch {
    collect_window_near(rows, store, None, |_| true)
}
/// Only near quote targets enter the finite relay lane; replies and legacy readers retain eager lookup.
pub fn collect_window_near(
    rows: &[Event],
    store: &Store,
    near: Option<&[String]>,
    loading: impl Fn(&str) -> bool,
) -> Prefetch {
    collect_bounded(rows, store, 301, near, loading)
}
fn collect_bounded(
    rows: &[Event],
    store: &Store,
    hydration_rows: usize,
    near: Option<&[String]>,
    loading: impl Fn(&str) -> bool,
) -> Prefetch {
    let mut out = Prefetch::default();
    let nested = near.is_some_and(|keys| {
        keys.iter()
            .any(|id| lava89_protocol::is_event_id(id) && store.get(id).is_none())
    });
    let near_profile = near.is_some_and(|keys| keys.iter().any(|key| key.starts_with("0:")));
    for event in rows.iter().take(600) {
        push(&mut out.deletions, event.id.clone(), 720);
        for relay in store.seen_on(&event.id) {
            push(&mut out.deletion_relays, relay.clone(), 12);
        }
        for (relay, _, write) in store.relay_list(&event.pubkey).unwrap_or_default() {
            if write {
                push(&mut out.deletion_relays, relay, 12);
            }
        }
    }
    for event in rows.iter().take(hydration_rows) {
        for key in
            std::iter::once(event.pubkey.clone()).chain(tag_values(event, "p").into_iter().take(3))
        {
            if store.profile(&key).is_none() {
                push(&mut out.people, key, 120);
            }
        }
        let wants = |id: &str| near.is_none_or(|ids| ids.iter().any(|key| key == id));
        let eager = !matches!(event.kind, 1 | 30023);
        let mut refs: Vec<_> = event_references(event)
            .into_iter()
            .filter(|r| {
                eager
                    || !matches!(
                        r.kind,
                        EventReferenceKind::Quote | EventReferenceKind::NostrEvent
                    )
                    || wants(&r.id)
            })
            .map(|r| (r.id, r.relays, r.author_pubkey))
            .collect();
        // Prioritize the actual direct parent (including positional references) within the same cap.
        if let Some(id) =
            lava89_protocol::reply_parent(event).filter(|id| lava89_protocol::is_event_id(id))
        {
            let hints = event
                .tags
                .iter()
                .filter(|tag| tag.first().is_some_and(|k| k == "e") && tag.get(1) == Some(&id))
                .filter_map(|tag| {
                    tag.get(2)
                        .and_then(|url| crate::engine::settings::strict_relay(url))
                })
                .take(8)
                .collect();
            refs.insert(0, (id, hints, None));
        }
        // Use the renderer's tokenizer too, so every rendered pointer is fetched.
        if has_reference_prefix(&event.content) {
            for part in segments(&event.content, &[]).into_iter().take(4096) {
                match part {
                    Segment::Quote { id, relays, .. } if eager || wants(&id) => {
                        refs.push((id, relays, None))
                    }
                    Segment::Ref(bech32) if eager || wants(&bech32) || near_profile => {
                        address(&mut out, store, &bech32, |key| eager || wants(key))
                    }
                    _ => {}
                }
            }
        }
        if event.kind != 42
            && crate::kinds::policy(event.kind).act != Some(crate::kinds::ActKind::Repost)
        {
            for (coordinate, hint) in profile_quotes(event) {
                // A q hint belongs to the inline slot too when both name the same profile.
                if eager
                    || out.addresses.iter().any(|(known, _)| known == &coordinate)
                    || wants(&coordinate.to_string())
                {
                    address_want(&mut out, store, coordinate, hint.map(str::to_owned));
                }
            }
        }
        for (id, relays, author) in refs {
            for relay in &relays {
                push(&mut out.deletion_relays, relay.clone(), 12);
            }
            let held = store.get(&id);
            if held.is_none() {
                if store.verified_deleted(&id) || store.verified_expired(&id) {
                    continue;
                }
                if loading(&id) {
                    if wants(&id) {
                        reference_hints::add(&mut out.hints, store, event, (&id, relays, author));
                    }
                    push(&mut out.notes, id, 120);
                }
            } else {
                // A quote inside a shown quote names its own relays; read only while a near card is empty.
                if let Some(quote) = held.filter(|_| nested) {
                    for r in event_references(&quote) {
                        if wants(&r.id) && store.get(&r.id).is_none() && loading(&r.id) {
                            let named = (r.id.as_str(), r.relays, r.author_pubkey);
                            reference_hints::add(&mut out.hints, store, &quote, named);
                        }
                    }
                }
                push(&mut out.deletions, id, 720);
            }
        }
    }
    out
}

fn address(out: &mut Prefetch, store: &Store, bech32: &str, wants: impl Fn(&str) -> bool) {
    let Some(NostrEntity::Naddr(pointer)) = decode_public(bech32) else {
        return;
    };
    let Some(coordinate) = coordinate(&pointer) else {
        return;
    };
    if !(wants(bech32) || coordinate.kind == 0 && wants(&coordinate.to_string())) {
        return;
    }
    address_want(out, store, coordinate, pointer.relays.into_iter().flatten());
}

fn address_want(
    out: &mut Prefetch,
    store: &Store,
    coordinate: Coordinate,
    hints: impl IntoIterator<Item = String>,
) {
    if let Some(event) = store.addressed_lease(&coordinate) {
        push(&mut out.deletions, event.id_hex(), 720);
        return;
    }
    let hints = hints
        .into_iter()
        .filter_map(|url| crate::engine::settings::strict_relay(&url));
    if let Some((_, relays)) = out
        .addresses
        .iter_mut()
        .find(|(known, _)| known == &coordinate)
    {
        for relay in hints {
            push(relays, relay, 8);
        }
    } else if out.addresses.len() < 32 {
        let mut relays = Vec::new();
        for relay in hints {
            push(&mut relays, relay, 8);
        }
        out.addresses.push((coordinate, relays));
    }
}
