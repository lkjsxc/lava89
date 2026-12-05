use crate::{
    content::{Segment, has_reference_prefix, references::profile_pointer, segments},
    engine::settings::strict_relay,
    store::Store,
};
use lava89_protocol::NostrTag;
use std::collections::BTreeMap;

pub(super) fn explicit(reference: &str) -> Option<&str> {
    let bech32 = reference.strip_prefix("nostr:").unwrap_or(reference);
    profile_pointer(bech32).map(|_| bech32)
}

pub(super) fn append(tags: &mut Vec<NostrTag>, content: &str, store: &Store) {
    if !has_reference_prefix(content) {
        return;
    }
    let mut profiles = BTreeMap::new();
    for part in segments(content, &[]) {
        let Segment::Ref(reference) = part else {
            continue;
        };
        let Some(pointer) = profile_pointer(&reference) else {
            continue;
        };
        let hint = profiles.entry(pointer.pubkey).or_insert(None);
        if hint.is_none() {
            *hint = pointer
                .relays
                .into_iter()
                .flatten()
                .find_map(|url| strict_relay(&url));
        }
    }
    for (pubkey, hint) in profiles {
        let mut tag = vec!["q".into(), format!("0:{pubkey}:")];
        let hint = hint.or_else(|| {
            let event = store.replaceable_lease(&pubkey, 0)?;
            store
                .seen_on(&event.id_hex())
                .into_iter()
                .find_map(|url| strict_relay(&url))
        });
        tag.extend(hint);
        tags.push(tag);
    }
}
