use super::*;
use crate::engine::protocol as p;
impl Query {
    pub fn convert(&self) -> Option<p::Query> {
        let source = match self.source.as_str() {
            "channels" => p::Source::Channels,
            "channel" => p::Source::Channel,
            "custom-feeds" => p::Source::CustomFeeds,
            "custom" => p::Source::Custom,
            "home" => p::Source::Home,
            "their-home" => p::Source::TheirHome,
            "people" => p::Source::People,
            "global" => p::Source::Global,
            "profile" => p::Source::Profile,
            "thread" => p::Source::Thread,
            "notifications" => p::Source::Notifications,
            "search" => p::Source::Search,
            "hashtag" => p::Source::Hashtag,
            "bookmarks" => p::Source::Bookmarks,
            "pins" => p::Source::Pins,
            "zaps" => p::Source::Zaps,
            "calendar" => p::Source::Calendar,
            "live" => p::Source::Live,
            "stream" => p::Source::Stream,
            "list" => p::Source::List,
            "relay" => p::Source::Relay,
            "followers" => p::Source::Followers,
            "following" => p::Source::Following,
            "mutes" => p::Source::Mutes,
            "relays" => p::Source::Relays,
            "diagnostics" => p::Source::Diagnostics,
            "media-servers" => p::Source::MediaServers,
            "emoji" | "emoji-list" | "emoji-sets" | "emoji-prefetch" => p::Source::Emoji,
            _ => return None,
        };
        let mut target = self
            .pubkey
            .clone()
            .or(self.id.clone())
            .or(self.tag.clone())
            .or(self.relay.clone());
        if source == p::Source::Relay {
            target = Some(crate::engine::settings::strict_relay(target.as_deref()?)?);
        }
        let reference = if source == p::Source::Channels {
            self.text.as_deref()
        } else {
            self.reference.as_deref()
        };
        let manifest_read = source == p::Source::Custom
            && self
                .applet
                .as_ref()
                .is_some_and(|read| read.events && read.manifests);
        let resolved = if self.source == "emoji-sets" {
            let value = reference.or(self.id.as_deref());
            let resolved = value
                .map(crate::engine::emoji_edit::lookup_reference)
                .transpose()
                .ok()?;
            target = resolved.as_ref().map(|r| r.0.clone());
            resolved
        } else {
            reference.and_then(|raw| resolve_reference(raw, source, manifest_read))
        };
        if source == p::Source::Channels {
            target = resolved.as_ref().map(|r| r.0.clone());
        } else if target.is_none()
            && let Some(reference) = reference
        {
            target = Some(if source == p::Source::People {
                reference.to_owned()
            } else {
                resolved.as_ref()?.0.clone()
            });
        }
        if source == p::Source::Stream && !crate::engine::live::valid(target.as_deref()) {
            return None;
        }
        if source == p::Source::Pins && !target.as_deref().is_some_and(lava89_protocol::is_pubkey) {
            return None;
        }
        if self.source == "emoji-sets" && self.scope.as_ref().is_some_and(|scope| !scope.valid()) {
            return None;
        }
        Some(p::Query {
            source,
            account: self.account.clone(),
            target,
            filters: p::Filters {
                scope: self.scope.clone().filter(|_| self.source == "emoji-sets"),
                authors: self.authors.clone(),
                applet: (source == p::Source::Custom)
                    .then(|| self.applet.clone())
                    .flatten(),
                custom_feed: self.custom_feed.clone(),
                custom_relays: None,
                custom_clock: None,
                since: self.since.map(|v| v.div_ceil(1000)),
                until: self.until.map(|v| v / 1000),
                types: self.types.as_ref().map(|v| {
                    v.iter()
                        .map(|s| {
                            if s == "reply" {
                                "replies".into()
                            } else {
                                format!("{s}s")
                            }
                        })
                        .collect()
                }),
                media: self.media.as_ref().map(|s| s == "only"),
                replies: self.replies,
                reposts: self.reposts,
                language: None,
                languages: self.language.clone(),
                text: if source == p::Source::Channels && resolved.is_some() {
                    None
                } else {
                    self.text.clone()
                },
                relay_hints: resolved.map(|r| r.1).unwrap_or_default(),
                phrases: self.phrases.clone(),
                exclude: self.exclude.clone(),
                has: self.has.clone(),
                from: if self.source == "people" {
                    self.reference
                        .clone()
                        .map(|r| vec![r])
                        .or(self.from.clone())
                } else {
                    self.from.clone()
                },
                notifications: self.notifications,
                show: if matches!(
                    self.source.as_str(),
                    "emoji-list" | "emoji-sets" | "emoji-prefetch"
                ) {
                    Some(self.source.clone())
                } else {
                    self.show.clone()
                },
            },
        })
    }
}

fn resolve_reference(
    raw: &str,
    source: p::Source,
    manifest_read: bool,
) -> Option<(String, Vec<String>)> {
    use lava89_protocol::{NostrEntity, decode_nip19, is_event_id};
    if source == p::Source::Channels {
        return crate::engine::channels::reference(raw);
    }
    let raw = raw.trim().strip_prefix("nostr:").unwrap_or(raw.trim());
    // A plain coordinate names a custom feed or a calendar event (checked by its source).
    if let Ok(address) = lava89_nips::address::Coordinate::parse(raw)
        && (source == p::Source::Calendar
            || source == p::Source::CustomFeeds
                && u64::from(address.kind) == crate::engine::custom_feed::catalog::KIND)
    {
        return Some((raw.to_owned(), vec![]));
    }
    if is_event_id(raw) {
        return Some((raw.to_owned(), vec![]));
    }
    let (target, hints) = match decode_nip19(raw)? {
        NostrEntity::Npub(pubkey) => (pubkey, None),
        NostrEntity::Nprofile(pointer) => (
            pointer.pubkey,
            pointer
                .relays
                .filter(|_| matches!(source, p::Source::Profile | p::Source::Pins)),
        ),
        NostrEntity::Note(id) => (id, None),
        NostrEntity::Nevent(pointer) => {
            if source == p::Source::Thread
                && pointer
                    .kind
                    .is_some_and(|kind| !crate::kinds::policy(kind).openable)
            {
                return None;
            }
            (pointer.id, pointer.relays)
        }
        NostrEntity::Naddr(pointer)
            if source == p::Source::Profile
                && pointer.kind == 0
                && pointer.identifier.is_empty() =>
        {
            (pointer.pubkey, pointer.relays)
        }
        NostrEntity::Naddr(pointer) => {
            if source == p::Source::Thread {
                let address = format!("{}:{}:{}", pointer.kind, pointer.pubkey, pointer.identifier);
                if !crate::kinds::policy(pointer.kind).openable
                    || lava89_nips::address::Coordinate::parse(&address).is_err()
                {
                    return None;
                }
            }
            (
                format!("{}:{}:{}", pointer.kind, pointer.pubkey, pointer.identifier),
                pointer.relays.filter(|_| {
                    matches!(
                        source,
                        p::Source::Thread | p::Source::CustomFeeds | p::Source::Calendar
                    ) || (manifest_read && crate::napplet::MANIFEST_KINDS.contains(&pointer.kind))
                }),
            )
        }
        NostrEntity::Nsec(_) => return None,
    };
    Some((
        target,
        hints
            .into_iter()
            .flatten()
            .filter_map(|url| crate::engine::settings::strict_relay(&url))
            .take(8)
            .collect(),
    ))
}

#[cfg(test)]
mod tests {
    use super::resolve_reference;
    use crate::engine::protocol::Source;
    use lava89_protocol::{AddressPointer, Nip19Error, encode_naddr};

    #[test]
    fn custom_address_hints_are_admitted_for_manifest_reads() -> Result<(), Nip19Error> {
        let relay = "wss://manifest.test/";
        let pointer = |kind| {
            encode_naddr(&AddressPointer {
                pubkey: "79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798".into(),
                identifier: "lamp".into(),
                kind,
                relays: Some(vec![relay.into()]),
            })
        };
        let manifest = pointer(35129)?;
        let article = pointer(30023)?;
        let hints = |reference, manifests| {
            resolve_reference(reference, Source::Custom, manifests).map(|(_, relays)| relays)
        };
        assert_eq!(hints(&manifest, true), Some(vec![relay.into()]));
        assert_eq!(hints(&manifest, false), Some(vec![]));
        assert_eq!(hints(&article, true), Some(vec![]));
        Ok(())
    }
}
