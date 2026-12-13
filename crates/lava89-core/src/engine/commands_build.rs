//! Prepare the unsigned event from the newest retained protocol state.
use super::*;
use crate::engine::calendar_events::rsvp;
impl Engine {
    pub(in crate::engine) fn build(
        &self,
        account: &str,
        action: Action,
        at: u64,
    ) -> Result<(UnsignedNostrEvent, Option<String>), &'static str> {
        let mut e = UnsignedNostrEvent {
            pubkey: account.into(),
            created_at: at,
            kind: 1,
            tags: vec![],
            content: String::new(),
        };
        let (mut profile_base, mut rsvp_base) = (None, None);
        match action {
            Action::Publish {
                kind,
                content,
                target,
                tags,
            } => {
                if content.len() > 65536 || tags.len() > 1000 {
                    return Err("event-too-large");
                }
                e.content = content;
                e.tags = tags;
                if kind == "channel" {
                    e.kind = 42;
                } else if kind == "live-chat" {
                    e.kind = lava89_nips::live::CHAT.into();
                } else if matches!(kind.as_str(), "long-form" | "long-form-draft") {
                    e.kind = crate::engine::wire::long_form(&kind, &mut e.tags, at);
                } else if kind == "custom-feed" {
                    use crate::engine::custom_feed::catalog;
                    e.kind = catalog::KIND;
                    profile_base = catalog::current(&self.store, account, &e.tags);
                    if let Some(previous) = &profile_base {
                        let next = previous.created_at.checked_add(1).ok_or("rejected")?;
                        e.created_at = e.created_at.max(next);
                        e.content.clone_from(&previous.content);
                        e.tags.extend(
                            previous
                                .tags
                                .iter()
                                .filter(|tag| {
                                    tag.first().is_some_and(|name| {
                                        !matches!(name.as_str(), "d" | "feed" | "title")
                                    })
                                })
                                .cloned(),
                        );
                        if e.tags.len() > 1000 {
                            return Err("event-too-large");
                        }
                    }
                } else if kind == "calendar-rsvp" {
                    rsvp_base = Some(rsvp::prepare(&self.store, account, &mut e)?);
                } else if let Some(kind) = kind.strip_prefix("applet:") {
                    e.kind = kind.parse::<u64>().map_err(|_| "unsupported-publication")?;
                    if !crate::engine::custom_feed::applet::publishable(e.kind)
                        || e.tags.iter().any(|tag| tag.is_empty() || tag.len() > 32)
                    {
                        return Err("unsupported-publication");
                    }
                } else if kind != "note" {
                    let parent = target
                        .as_deref()
                        .and_then(|id| self.store.get(id))
                        .ok_or("target-unavailable")?;
                    match kind.as_str() {
                        "reply" => {
                            if let Some(id) = lava89_protocol::channel_id(&parent) {
                                e.kind = 42;
                                e.tags.extend(self.channel_tags(&id, Some(&parent))?);
                            } else {
                                e.tags.extend(lava89_protocol::reply_tags(&parent));
                            }
                        }
                        "quote" => {
                            e.tags.push(vec!["q".into(), parent.id.clone()]);
                            e.tags.push(vec!["p".into(), parent.pubkey.clone()]);
                        }
                        "repost" => {
                            e.kind = lava89_protocol::repost_kind(&parent);
                            e.tags.extend(lava89_protocol::repost_tags(&parent));
                            e.content =
                                serde_json::to_string(&*parent).map_err(|_| "serialization")?;
                        }
                        "reaction" => {
                            e.kind = 7;
                            e.tags.extend(lava89_protocol::reaction_tags(&parent, None));
                            if let Ok(m) = crate::napplet::Manifest::from_verified(&parent)
                                && m.kind != 5129
                            {
                                e.tags.push(vec![
                                    "a".into(),
                                    format!("{}:{}:{}", m.kind, m.author, m.identifier),
                                ]);
                            }
                        }
                        "delete" => {
                            if parent.pubkey != account {
                                return Err("not-author");
                            }
                            e.kind = 5;
                            e.tags.push(vec!["e".into(), parent.id.clone()]);
                        }
                        _ => return Err("unsupported-publication"),
                    }
                }
            }
            Action::ChannelJoin { id, on } => {
                if !lava89_protocol::is_event_id(&id)
                    || self.store.get(&id).is_some_and(|e| e.kind != 40)
                {
                    return Err("rejected");
                }
                e.kind = 10005;
                self.edit_list(&mut e, "e", id, on)?;
            }
            Action::ChannelSave { id, channel } => self.channel_save(&mut e, id, channel)?,
            Action::Follow { pubkey, value } => {
                if !is_pubkey(&pubkey) {
                    return Err("invalid-pubkey");
                }
                e.kind = 3;
                profile_base = self.store.replaceable(account, 3);
                self.edit_list(&mut e, "p", pubkey, value)?;
            }
            Action::Petname { pubkey, name } => {
                profile_base = Some(crate::engine::petnames::edit(
                    &self.store,
                    &mut e,
                    &pubkey,
                    &name,
                )?);
            }
            Action::Mute {
                kind,
                target,
                value,
            } => {
                e.kind = 10000;
                profile_base = self.store.replaceable(account, 10000);
                let key = match kind.as_str() {
                    "person" => "p",
                    "word" => "word",
                    "hashtag" => "t",
                    "thread" => "e",
                    _ => return Err("invalid-mute"),
                };
                self.edit_list(&mut e, key, target, value)?;
            }
            Action::MutePrepared {
                base,
                tags,
                content,
            } => {
                e.kind = 10000;
                profile_base = self.store.replaceable(account, 10000);
                if profile_base.as_ref().map(|event| event.id.as_str()) != base.as_deref() {
                    return Err("stale-list");
                }
                e.tags = tags;
                e.content = content;
            }
            Action::Bookmark { id, value } => {
                e.kind = 10003;
                self.edit_list(&mut e, "e", id, value)?;
            }
            Action::Pin { id, value } => {
                profile_base = self.store.replaceable(account, 10001);
                crate::engine::pins::edit(self, &mut e, &id, value)?;
            }
            Action::EmojiSet { change } => {
                profile_base = crate::engine::emoji_home::build(&self.store, &mut e, change)?;
            }
            Action::EmojiEdit { change, on } => {
                profile_base = self.store.replaceable(account, 10030);
                crate::engine::emoji_edit::edit(self, &mut e, &change, on)?;
            }
            Action::ProfileSave { content } => {
                e.kind = 0;
                profile_base = self.store.replaceable(account, e.kind);
                if let Some(previous) = profile_base.as_ref() {
                    e.tags.clone_from(&previous.tags);
                }
                e.content = crate::store::Profile::edit_content(
                    profile_base.as_ref().map(|event| event.content.as_str()),
                    &content,
                )?;
            }
            Action::RelaysSave { relays } => {
                if relays.len() > 64 {
                    return Err("invalid-relay");
                }
                e.kind = 10002;
                for r in relays {
                    let url =
                        crate::engine::settings::strict_relay(&r.url).ok_or("invalid-relay")?;
                    if !r.read && !r.write {
                        continue;
                    }
                    let mut tag = vec!["r".into(), url];
                    match (r.read, r.write) {
                        (true, true) => {}
                        (true, false) => tag.push("read".into()),
                        (false, true) => tag.push("write".into()),
                        (false, false) => unreachable!(),
                    }
                    e.tags.push(tag);
                }
            }
            Action::ServersSave { servers } => {
                e.kind = 10063;
                for server in servers {
                    if !crate::engine::settings::valid_server(&server) {
                        return Err("invalid-server");
                    }
                    e.tags.push(vec!["server".into(), server]);
                }
            }
            Action::Upload { .. } => return Err("upload-not-implemented"),
            Action::EmojiRetry { .. } => return Err("rejected"),
        }
        if self.care_stale_list(account, e.kind, at) {
            return Err("follow-list-newer");
        }
        if crate::kinds::policy(e.kind).monotonic_write
            && let Some(previous) = profile_base
                .clone()
                .or_else(|| self.store.replaceable(account, e.kind))
        {
            if matches!(e.kind, 0 | 3 | 10000 | 10001 | 10030) && previous.created_at == u64::MAX {
                return Err("rejected");
            }
            e.created_at = e.created_at.max(previous.created_at.saturating_add(1));
        }
        self.apply_client_tag(&mut e);
        if crate::kinds::policy(e.kind).derived_tags {
            e.tags = lava89_protocol::content_derived_tags(&e.content, &[], &e.tags);
            if e.tags.len() > 1000 {
                return Err("event-too-large");
            }
        }
        Ok((e, rsvp_base.or(profile_base.map(|b| b.id.clone()))))
    }
}
