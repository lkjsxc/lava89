//! Displayed authors plus bounded reference context; follows only the last act target.
use crate::{
    content::{Segment, decode_public, has_reference_prefix, segments},
    store::{Event, Store},
};
use lava89_protocol::{NostrEntity, event_references, tags::tag_values};
use std::collections::{BTreeMap, BTreeSet};
pub(super) fn visit(
    store: &Store,
    e: &Event,
    depth: usize,
    out: &mut BTreeMap<String, BTreeSet<String>>,
) {
    let relays: BTreeSet<_> = store.seen_on(&e.id).iter().cloned().collect();
    for key in std::iter::once(e.pubkey.clone()).chain(tag_values(e, "p").into_iter().take(3)) {
        if out.len() < 6000 || out.contains_key(&key) {
            out.entry(key).or_default().extend(relays.clone());
        }
    }
    // A receipt is signed by a wallet server; its row names the zapper. The optional `P` tag spares reading the request.
    if e.kind == 9735
        && let Some(key) = tag_values(e, "P")
            .into_iter()
            .next()
            .or_else(|| crate::engine::acts::zapper(e))
        && (out.len() < 6000 || out.contains_key(&key))
    {
        out.entry(key).or_default().extend(relays.clone());
    }
    // Repost headers are projected from referencing wrappers, not just targets.
    for wrapper in store
        .referencing(&e.id)
        .into_iter()
        .filter(|r| {
            matches!(r.kind, 6 | 16)
                && crate::engine::acts::target(r).as_deref() == Some(e.id.as_str())
        })
        .take(3)
    {
        if out.len() < 6000 || out.contains_key(&wrapper.pubkey) {
            out.entry(wrapper.pubkey.clone())
                .or_default()
                .extend(store.seen_on(&wrapper.id).iter().cloned());
        }
    }
    if super::super::acts::is_act(e.kind) {
        if depth < 4
            && let Some(target) = super::super::acts::target(e).and_then(|id| store.get(&id))
        {
            visit(store, &target, depth + 1, out);
        }
        return;
    }
    if depth >= 2 {
        return;
    }
    let inline = if has_reference_prefix(&e.content) {
        segments(&e.content, &[])
    } else {
        vec![]
    };
    for segment in inline.iter().take(4096) {
        let (key, hints) = match segment {
            Segment::Mention(key) => (key.clone(), None),
            Segment::Ref(reference) => match decode_public(reference) {
                Some(NostrEntity::Naddr(p)) => (p.pubkey, p.relays),
                _ => continue,
            },
            _ => continue,
        };
        if out.len() < 6000 || out.contains_key(&key) {
            let known = out.entry(key).or_default();
            known.extend(relays.iter().cloned());
            for relay in hints.into_iter().flatten().take(8) {
                if known.len() >= 12 {
                    break;
                }
                if let Some(relay) = crate::engine::settings::strict_relay(&relay) {
                    known.insert(relay);
                }
            }
        }
    }
    let ids = lava89_protocol::reply_parent(e)
        .into_iter()
        .chain(event_references(e).into_iter().map(|r| r.id))
        .chain(inline.into_iter().filter_map(|s| match s {
            Segment::Quote { id, .. } => Some(id),
            _ => None,
        }));
    for id in ids.take(120) {
        if let Some(target) = store.get(&id) {
            visit(store, &target, depth + 1, out);
        }
    }
}
