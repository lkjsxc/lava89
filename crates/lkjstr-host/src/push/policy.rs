use super::store::{Device, Language};
use lkjstr_protocol::{
    EventPointer, NostrEvent, encode_nevent, is_event_id, reply_root, zap_receipt_amount_msats,
    zap_target_event_id,
};
use serde::Serialize;

pub(super) const KINDS: [u64; 7] = [1, 1111, 6, 16, 7, 9735, 1059];
pub(super) const MESSAGE: u64 = 1059;
pub(super) const WAIT: u64 = 30;

pub(super) fn kind_bit(kind: u64) -> Option<u8> {
    Some(1 << KINDS.iter().position(|&k| k == kind)?)
}

pub(super) fn tag_values<'a>(
    event: &'a NostrEvent,
    kind: &'a str,
) -> impl Iterator<Item = &'a str> {
    event.tags.iter().filter_map(move |tag| {
        (tag.first()?.as_str() == kind)
            .then(|| tag.get(1).map(String::as_str))
            .flatten()
    })
}

pub(super) fn matches(
    device: &Device,
    event: &NostrEvent,
    actor: &str,
    mute: Option<&NostrEvent>,
    at: u64,
) -> bool {
    kind_bit(event.kind).is_some_and(|bit| device.kinds & bit != 0)
        && actor != device.account
        && event.pubkey != device.account
        && event.created_at <= at + 60
        && if event.kind == MESSAGE {
            event.created_at >= at.saturating_sub(3 * 24 * 3600)
        } else {
            event.created_at >= device.started
        }
        && tag_values(event, "p").any(|account| account == device.account)
        && !mute.is_some_and(|list| muted(list, event, actor))
}

fn muted(list: &NostrEvent, event: &NostrEvent, actor: &str) -> bool {
    let text = (event.kind != MESSAGE).then(|| event.content.to_lowercase());
    list.tags.iter().any(|tag| {
        let [name, value, ..] = tag.as_slice() else {
            return false;
        };
        if value.is_empty() {
            return false;
        }
        match name.as_str() {
            "p" => value == actor || value == &event.pubkey,
            "e" => value == &event.id || tag_values(event, "e").any(|id| id == value),
            "a" => tag_values(event, "a").any(|id| id == value),
            "t" => tag_values(event, "t").any(|name| name.eq_ignore_ascii_case(value)),
            "word" => text
                .as_ref()
                .is_some_and(|text| text.contains(&value.to_lowercase())),
            _ => false,
        }
    })
}

pub(super) fn zap_actor(event: &NostrEvent) -> Option<String> {
    if event.kind != 9735 {
        return None;
    }
    let description = tag_values(event, "description").next()?;
    let request = lkjstr_protocol::parse_nostr_event_json(description, None).ok()?;
    (request.kind == 9734
        && tag_values(&request, "p").any(|target| tag_values(event, "p").any(|p| p == target))
        && matches!(
            lkjstr_protocol::verify_event(&request),
            lkjstr_protocol::VerificationResult::Ok(_)
        ))
    .then_some(request.pubkey)
}

#[derive(Serialize)]
pub(super) struct Payload {
    title: String,
    body: String,
    url: String,
    tag: String,
}

pub(super) struct Notice {
    pub actor: String,
    kind: u64,
    reply: bool,
    body: String,
    url: String,
}

impl Notice {
    pub fn new(event: &NostrEvent, relay: &str, actor: String) -> Self {
        let body = match event.kind {
            1 | 1111 => clean(&event.content, 120),
            7 => match event.content.as_str() {
                "" | "+" => "❤️".into(),
                "-" => "👎".into(),
                emoji => clean(emoji, 64),
            },
            9735 => zap_receipt_amount_msats(event)
                .map(format_sats)
                .unwrap_or_default(),
            _ => String::new(),
        };
        Self {
            actor,
            kind: event.kind,
            reply: event.kind == 1111 || reply_root(event).is_some(),
            body,
            url: url(event, relay),
        }
    }

    pub fn payload(&self, name: Option<&str>, lang: Language, more: u32) -> Payload {
        let ja = matches!(lang, Language::Ja);
        let (en, japanese) = match self.kind {
            1 | 1111 if self.reply => ("replied to you", "が返信しました"),
            1 => ("mentioned you", "があなたをメンションしました"),
            6 | 16 => ("reposted your note", "がリポストしました"),
            7 => ("reacted to your note", "がリアクションしました"),
            9735 => ("zapped you", "がザップしました"),
            _ => ("", ""),
        };
        let name = name.unwrap_or_else(|| self.actor.get(..8).unwrap_or_default());
        let title = if self.kind == MESSAGE {
            if ja {
                "新しいメッセージ".into()
            } else {
                "New message".into()
            }
        } else if ja {
            format!("{name}{japanese}")
        } else {
            format!("{name} {en}")
        };
        let mut body = self.body.clone();
        if more > 0 && self.kind != MESSAGE {
            if !body.is_empty() {
                body.push('\n');
            }
            body.push_str(&if ja {
                format!("ほか{more}件")
            } else {
                format!("and {more} more")
            });
        }
        Payload {
            title,
            body,
            url: self.url.clone(),
            tag: format!("lkjstr-push-{}", self.kind),
        }
    }
}

fn url(event: &NostrEvent, relay: &str) -> String {
    if event.kind == MESSAGE {
        return "/messages".into();
    }
    let id = match event.kind {
        1 | 1111 => Some(event.id.clone()),
        9735 => zap_target_event_id(event).filter(|id| is_event_id(id)),
        _ => tag_values(event, "e")
            .filter(|id| is_event_id(id))
            .last()
            .map(str::to_owned),
    };
    id.and_then(|id| {
        encode_nevent(&EventPointer {
            id,
            relays: (relay.len() <= 240).then(|| vec![relay.to_owned()]),
            author: matches!(event.kind, 1 | 1111).then(|| event.pubkey.clone()),
            kind: matches!(event.kind, 1 | 1111).then_some(event.kind),
        })
        .ok()
    })
    .map_or_else(|| "/notifications".into(), |note| format!("/n/{note}"))
}

pub(super) fn clean(value: &str, n: usize) -> String {
    value
        .chars()
        .filter(|c| !c.is_control() || c.is_whitespace())
        .take(n)
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn format_sats(amount: u64) -> String {
    let sats = amount / 1000;
    let fraction = amount % 1000;
    if fraction == 0 {
        format!("{sats} sats")
    } else {
        let decimal = format!("{fraction:03}");
        format!("{sats}.{} sats", decimal.trim_end_matches('0'))
    }
}

pub(super) fn test(lang: Language) -> Payload {
    Payload {
        title: "lkjstr".into(),
        body: match lang {
            Language::En => "Test notification".into(),
            Language::Ja => "テスト通知".into(),
        },
        url: "/notifications".into(),
        tag: "lkjstr-push-test".into(),
    }
}
