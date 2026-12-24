//! Account-isolated, bounded private messages; plaintext is never in the event store.
mod budget;
pub mod delivery;
pub mod drafts;
pub mod editors;
mod lifetime;
mod projection;
mod retention;
pub mod routing;
pub mod types;
mod view;
use lava89_nips::{
    dm,
    event::{Event, Rumor, unique},
};
use std::collections::{BTreeMap, BTreeSet};
pub use types::{Conversation, Draft, Emoji, Mark, Message, Query, Reply, Snapshot};
pub const MAX_TEXT: usize = 16 * 1024;
pub const MAX_PARTICIPANTS: usize = 32;

/// Only read marks serialize. Live and archive have independent session byte budgets.
#[derive(Default)]
pub struct Inbox {
    messages: BTreeMap<(String, String), Message>,
    archive: BTreeMap<(String, String), Message>,
    archive_revision: u64,
    byte_budget: Option<usize>,
    live_bytes: usize,
    archive_bytes: usize,
    pub marks: BTreeMap<String, Mark>, // <=4096 account/conversation pairs
    pub revision: u64,
}
pub fn conversation(participants: &BTreeSet<String>) -> String {
    lava89_protocol::upload::hash(
        participants
            .iter()
            .cloned()
            .collect::<Vec<_>>()
            .join(":")
            .as_bytes(),
    )
}
pub fn draft(account: &str, input: &Draft, now: u64) -> Result<Rumor, &'static str> {
    if input.text.is_empty()
        || input.text.len() > MAX_TEXT
        || input.recipients.is_empty()
        || input.recipients.len() >= MAX_PARTICIPANTS
        || input.subject.as_ref().is_some_and(|s| s.len() > 256)
    {
        return Err("rejected");
    }
    let mut event = dm::message(
        account.into(),
        &input.recipients,
        &input.text,
        now,
        input.reply_to.as_deref(),
        input.subject.as_deref(),
    )
    .map_err(|_| "rejected")?
    .data;
    if let Some(emoji) = &input.emoji {
        if emoji.len() > 64
            || emoji
                .iter()
                .map(|e| e.code.len() + e.url.len())
                .sum::<usize>()
                > 16384
        {
            return Err("too-large");
        }
        let mut seen = BTreeSet::new();
        for e in emoji {
            if e.code.len() > 64
                || e.url.len() > 2048
                || !lava89_protocol::valid_custom_emoji_shortcode(&e.code)
                || !lava89_protocol::valid_custom_emoji_url(&e.url)
            {
                return Err("rejected");
            }
            if input.text.contains(&format!(":{}:", e.code)) && seen.insert(&e.code) {
                event
                    .tags
                    .push(vec!["emoji".into(), e.code.clone(), e.url.clone()]);
            }
        }
    }
    event.rumor().map_err(|_| "rejected")
}
impl Inbox {
    /// Accept only a rumor authenticated by the signature-bound seal pipeline.
    pub fn insert(&mut self, account: &str, rumor: Rumor) -> Result<bool, &'static str> {
        self.insert_reading(account, rumor, [])
    }
    pub fn insert_reading<'a>(
        &mut self,
        account: &str,
        rumor: Rumor,
        readers: impl IntoIterator<Item = &'a Query>,
    ) -> Result<bool, &'static str> {
        let peers = dm::participants(&rumor).map_err(|_| "rejected")?;
        if !peers.contains(account)
            || peers.len() > MAX_PARTICIPANTS
            || rumor.data.content.len() > MAX_TEXT
        {
            return Err("rejected");
        }
        let segments = view::segments(&rumor.data.content, &rumor.data.tags);
        let message = Message {
            retained_bytes: 0,
            id: rumor.id,
            conversation: conversation(&peers),
            author: rumor.data.pubkey,
            participants: peers.into_iter().collect(),
            at: rumor.data.created_at.saturating_mul(1000),
            text: rumor.data.content,
            reply_to: unique(&rumor.data.tags, "e")
                .map_err(|_| "rejected")?
                .map(str::to_owned),
            subject: unique(&rumor.data.tags, "subject")
                .map_err(|_| "rejected")?
                .map(str::to_owned),
            legacy: false,
            unread: false,
            segments: Some(segments),
            reply: None,
        };
        self.insert_message(account, message, readers)
    }
    /// Legacy author/recipient and signature are checked before accepting decrypted content.
    pub fn insert_legacy(
        &mut self,
        account: &str,
        event: &Event,
        text: String,
    ) -> Result<bool, &'static str> {
        self.insert_legacy_reading(account, event, text, [])
    }
    pub fn insert_legacy_reading<'a>(
        &mut self,
        account: &str,
        event: &Event,
        text: String,
        readers: impl IntoIterator<Item = &'a Query>,
    ) -> Result<bool, &'static str> {
        let peer = lava89_nips::nip04::peer(event, account).map_err(|_| "rejected")?;
        if text.len() > MAX_TEXT {
            return Err("too-large");
        }
        let peers = BTreeSet::from([account.to_owned(), peer]);
        let segments = view::segments(&text, &event.data.tags);
        let message = Message {
            retained_bytes: 0,
            id: event.id.clone(),
            conversation: conversation(&peers),
            author: event.data.pubkey.clone(),
            participants: peers.into_iter().collect(),
            at: event.data.created_at.saturating_mul(1000),
            text,
            reply_to: unique(&event.data.tags, "e")
                .map_err(|_| "rejected")?
                .map(str::to_owned),
            subject: None,
            legacy: true,
            unread: false,
            segments: Some(segments),
            reply: None,
        };
        self.insert_message(account, message, readers)
    }
    fn messages(&self, archive: bool) -> &BTreeMap<(String, String), Message> {
        if archive {
            &self.archive
        } else {
            &self.messages
        }
    }
    pub fn revision(&self, query: &Query) -> u64 {
        if query.archive {
            self.archive_revision
        } else {
            self.revision
        }
    }
    pub fn seen(&mut self, account: &str, room: &str) -> Result<(), &'static str> {
        let key = format!("{account}:{room}");
        if self.marks.len() >= 4096 && !self.marks.contains_key(&key) {
            return Err("too-large");
        }
        // A restart decrypts wraps out of order, so the newest row held now can be
        // older than what was already read. The watermark only moves forward.
        let mut mark = self.marks.get(&key).cloned().unwrap_or_default();
        let mut found = false;
        for ((owner, _), row) in &self.messages {
            if owner != account || row.conversation != room {
                continue;
            }
            found = true;
            if row.at > mark.at {
                mark = Mark {
                    at: row.at,
                    ids: BTreeSet::new(),
                };
            }
            if row.at == mark.at {
                mark.ids.insert(row.id.clone());
            }
        }
        if !found {
            return Err("not-found");
        }
        self.marks.insert(key, mark);
        self.revision = self.revision.wrapping_add(1);
        Ok(())
    }
    pub fn restore_marks(&mut self, raw: &str) -> Result<(), &'static str> {
        if raw.len() > 4 * 1024 * 1024 {
            return Err("too-large");
        }
        let marks: BTreeMap<String, Mark> = serde_json::from_str(raw).map_err(|_| "rejected")?;
        if marks.len() > 4096
            || marks
                .values()
                .flat_map(|m| &m.ids)
                .any(|id| !lava89_protocol::is_event_id(id))
            || marks.keys().any(|k| {
                !k.split_once(':').is_some_and(|(a, c)| {
                    lava89_protocol::is_pubkey(a) && lava89_protocol::is_event_id(c)
                })
            })
        {
            return Err("rejected");
        }
        self.marks = marks;
        self.revision = self.revision.wrapping_add(1);
        Ok(())
    }
}

pub mod signers;
