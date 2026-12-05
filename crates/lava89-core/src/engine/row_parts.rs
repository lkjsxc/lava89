use super::{Segment, event_emoji};
use crate::content::{
    Segment as Part,
    references::{profile_coordinate, profile_quotes, profile_reference},
    segments,
};
use lava89_protocol::{NostrEvent, tags::tag_values};
use std::collections::BTreeSet;

const MAX_PARTS: usize = 4096;

fn repost(event: &NostrEvent) -> bool {
    crate::kinds::policy(event.kind).act == Some(crate::kinds::ActKind::Repost)
}

pub(super) fn parts(event: &NostrEvent) -> impl Iterator<Item = Part> {
    let mut parts = if repost(event) {
        Vec::new()
    } else {
        segments(&event.content, &event_emoji(event))
    };
    crate::engine::row_media::attachments(event, &mut parts);
    if repost(event)
        && let Some(id) = crate::engine::acts::target(event)
    {
        parts.push(event_quote(id));
    }
    for id in tag_values(event, "q") {
        if profile_coordinate(&id).is_none()
            && !parts
                .iter()
                .any(|part| matches!(part, Part::Quote { id: existing, .. } if *existing == id))
        {
            parts.push(event_quote(id));
        }
    }
    parts.into_iter().take(MAX_PARTS)
}

fn event_quote(id: String) -> Part {
    Part::Quote {
        id,
        relays: vec![],
        reference: None,
    }
}

pub(super) fn append_profile_quotes(
    event: &NostrEvent,
    parts: &mut Vec<Segment>,
    mut inline: BTreeSet<String>,
) {
    // Channels use text links in place of embedded cards.
    if repost(event) || event.kind == 42 {
        return;
    }
    for (address, _) in profile_quotes(event) {
        if parts.len() == MAX_PARTS {
            break;
        }
        if !inline.contains(&address.pubkey)
            && let Some(bech32) = profile_reference(&address)
        {
            inline.insert(address.pubkey);
            parts.push(Segment::ProfileQuote { bech32 });
        }
    }
}
