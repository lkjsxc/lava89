use super::actions::Publish as P;
use crate::engine::{Engine, protocol as p};
use lava89_protocol::{
    CustomEmoji, custom_emoji_reaction_shortcode, custom_emoji_tag_parts, emoji_tags,
};
#[path = "publish_profile_quotes.rs"]
mod profile_quotes;

pub(in crate::engine) fn publish(
    what: P,
    engine: &Engine,
    account: &str,
) -> Result<p::Action, &'static str> {
    let (kind, content, target, tags) = match what {
        P::Applet {
            kind,
            content,
            tags,
        } => {
            return Ok(p::Action::Publish {
                kind: format!("applet:{kind}"),
                content,
                target: None,
                tags,
            });
        }
        P::CustomFeed {
            identifier,
            title,
            feed,
        } => (
            "custom-feed",
            String::new(),
            None,
            crate::engine::custom_feed::catalog::tags(
                &engine.store,
                account,
                identifier,
                title,
                feed,
            )?,
        ),
        P::Note { draft, .. } => {
            let (mut text, mentions) =
                super::mentions::expand(&draft.text, draft.mentions.unwrap_or_default());
            let mut tags = vec![];
            if let Some(form) = &draft.long_form {
                long_form_tags(form, &mut tags)?;
            }
            if let Some(cw) = draft.cw {
                tags.push(vec!["content-warning".into(), cw]);
            }
            let emoji = draft
                .emoji
                .unwrap_or_default()
                .into_iter()
                .filter_map(|e| CustomEmoji::from_parts(&e.code, &e.url, e.address.as_deref()))
                .collect::<Vec<_>>();
            tags.extend(emoji_tags(&text, &emoji));
            for m in draft.media.unwrap_or_default() {
                if !m.url.starts_with("https://") {
                    return Err("unsupported");
                }
                // Long-form Markdown places its own images; the address is not appended.
                if draft.long_form.is_none() {
                    text.push_str(&format!("\n{}", m.url));
                }
                let mut tag = vec![
                    "imeta".into(),
                    format!("url {}", m.url),
                    format!("m {}", m.mime),
                ];
                if let (Some(w), Some(h)) = (m.w, m.h) {
                    tag.push(format!("dim {w}x{h}"));
                }
                if let Some(alt) = m.alt {
                    tag.push(format!("alt {alt}"));
                }
                if let Some(hash) = m.sha256 {
                    tag.push(format!("x {hash}"));
                }
                tags.push(tag);
            }
            if let Some(reference) = draft.quote.as_deref().and_then(profile_quotes::explicit) {
                text.push_str(&format!("\nnostr:{reference}"));
            } else if let Some(id) = draft.quote {
                let parent = engine.store.get(&id).ok_or("not-found")?;
                tags.push(vec!["q".into(), id.clone()]);
                tags.push(vec!["p".into(), parent.pubkey.clone()]);
                text.push_str(&format!(
                    "\nnostr:{}",
                    lava89_protocol::encode_note(&id).map_err(|_| "not-found")?
                ));
            }
            profile_quotes::append(&mut tags, &text, &engine.store);
            let channel = draft.channel.or_else(|| {
                draft
                    .reply_to
                    .as_deref()
                    .and_then(|id| engine.store.get(id))
                    .and_then(|e| lava89_protocol::channel_id(&e))
            });
            if let Some(id) = &channel {
                let parent = draft
                    .reply_to
                    .as_deref()
                    .and_then(|id| engine.store.get(id));
                if draft.reply_to.is_some() && parent.is_none() {
                    return Err("not-found");
                }
                tags.extend(engine.channel_tags(id, parent.as_deref())?);
            }
            let live = match draft.live.as_deref() {
                Some(_) if channel.is_some() || draft.reply_to.is_some() => return Err("rejected"),
                Some(raw) => Some(crate::engine::live::coordinate(Some(raw)).ok_or("rejected")?),
                None => None,
            };
            if let Some(c) = &live {
                let relay = engine
                    .store
                    .addressed(c)
                    .and_then(|e| engine.store.seen_on(&e.id).into_iter().next());
                tags.extend(lava89_nips::live::chat_tags(
                    &c.to_string(),
                    relay.as_deref(),
                ));
            }
            tags.extend(mentions);
            (
                if channel.is_some() {
                    "channel"
                } else if live.is_some() {
                    "live-chat"
                } else if let Some(form) = &draft.long_form {
                    if form.draft {
                        "long-form-draft"
                    } else {
                        "long-form"
                    }
                } else if draft.reply_to.is_some() {
                    "reply"
                } else {
                    "note"
                },
                text,
                draft.reply_to,
                tags,
            )
        }
        P::Repost { id } => {
            engine.store.get(&id).ok_or("not-found")?;
            ("repost", String::new(), Some(id), vec![])
        }
        P::Reaction {
            id,
            emoji,
            url,
            address,
        } => {
            engine.store.get(&id).ok_or("not-found")?;
            let tags = url
                .as_deref()
                .and_then(|url| {
                    let code = custom_emoji_reaction_shortcode(&emoji)?;
                    CustomEmoji::from_parts(&code, url, address.as_deref())
                })
                .map(|e| vec![custom_emoji_tag_parts(&e)])
                .unwrap_or_default();
            ("reaction", emoji, Some(id), tags)
        }
        P::NappletReaction {
            target,
            emoji,
            url,
            address,
        } => return super::napplet_reaction::publish(engine, target, emoji, url, address),
        P::NappletUnreact { ids } => return super::napplet_reaction::remove(engine, account, ids),
        // The engine checks the address and status and makes every other tag.
        P::Rsvp { address, status } => (
            "calendar-rsvp",
            String::new(),
            None,
            vec![vec!["a".into(), address], vec!["status".into(), status]],
        ),
        P::Delete { id, of, emoji, url } => {
            let mut ids =
                super::napplet_post::deletion_targets(engine, account, id, of, emoji, url);
            ids.sort();
            ids.dedup();
            let first = ids.pop().ok_or("not-found")?;
            (
                "delete",
                String::new(),
                Some(first),
                ids.into_iter().map(|id| vec!["e".into(), id]).collect(),
            )
        }
    };
    Ok(p::Action::Publish {
        kind: kind.into(),
        content,
        target,
        tags,
    })
}
const MAX_TOPICS: usize = 12;

/// NIP-23 tags: `d`, then `title`, `summary`, `image`, `published_at` (articles only) and one `t` per topic.
fn long_form_tags(
    form: &super::actions::LongForm,
    tags: &mut Vec<Vec<String>>,
) -> Result<(), &'static str> {
    if form.identifier.trim().is_empty() || form.identifier.chars().count() > 200 {
        return Err("unsupported");
    }
    tags.push(vec!["d".into(), form.identifier.clone()]);
    for (name, value) in [
        ("title", &form.title),
        ("summary", &form.summary),
        ("image", &form.image),
    ] {
        let Some(value) = value.as_deref().map(str::trim).filter(|v| !v.is_empty()) else {
            continue;
        };
        if name == "image" && !(value.starts_with("https://") || value.starts_with("http://")) {
            return Err("unsupported");
        }
        tags.push(vec![name.into(), value.into()]);
    }
    if let Some(at) = form.published_at.filter(|_| !form.draft) {
        tags.push(vec!["published_at".into(), (at / 1000).to_string()]);
    }
    let mut seen: Vec<String> = Vec::new();
    for topic in &form.topics {
        let topic = topic.trim().trim_start_matches('#').trim();
        if topic.is_empty()
            || seen.len() >= MAX_TOPICS
            || seen.iter().any(|t| t.eq_ignore_ascii_case(topic))
        {
            continue;
        }
        seen.push(topic.into());
        tags.push(vec!["t".into(), topic.into()]);
    }
    Ok(())
}

/// The event kind of a long-form publication. A published article states its first publication time; without
/// one from the editor, that is this signing time. Drafts never carry it.
pub(crate) fn long_form(kind: &str, tags: &mut Vec<Vec<String>>, at: u64) -> u64 {
    if kind == "long-form-draft" {
        return 30024;
    }
    if !tags
        .iter()
        .any(|t| t.first().is_some_and(|k| k == "published_at"))
    {
        tags.push(vec!["published_at".into(), at.to_string()]);
    }
    30023
}
