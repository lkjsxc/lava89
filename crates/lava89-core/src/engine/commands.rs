use super::{
    Engine, Signing,
    protocol::{Action, Output},
};
use lava89_protocol::{NostrEvent, UnsignedNostrEvent, is_pubkey};
/// How long the signer may hold one event.
pub(super) const SIGN_MS: u64 = 60_000;
impl Engine {
    pub(super) fn action(
        &mut self,
        req: String,
        account: String,
        action: Action,
        now: u64,
        wall_ms: u64,
    ) {
        if let Action::EmojiRetry { id } = action {
            self.retry_emoji_edit(req, account, id, now);
        } else if matches!(
            action,
            Action::Petname { .. }
                | Action::Follow { .. }
                | Action::FollowMany(_)
                | Action::Mute { .. }
                | Action::MutePrepared { .. }
                | Action::Bookmark { .. }
        ) || matches!(&action, Action::Publish { kind, .. } if kind == "applet:3")
        {
            // A list edit reads the account's list from its relays first (channel_pending.rs).
            if !is_pubkey(&account) {
                self.error(Some(req), "invalid-account");
                return;
            }
            if self.signing.contains_key(&req) || self.channel_pending.contains_key(&req) {
                self.error(Some(req), "action-limit-or-duplicate");
                return;
            }
            if let Action::FollowMany(selection) = &action
                && let Err(code) = self.check_follow_selection(&account, selection)
            {
                return self.error(Some(req), code);
            }
            if let Some(code) = invalid_list_edit(&action) {
                self.error(Some(req), code);
                return;
            }
            self.defer_channel_action(req, account, action, now);
        } else if matches!(action, Action::EmojiEdit { .. }) {
            self.start_emoji_edit(req, account, action, now);
        } else {
            self.prepare_action_at(req, account, action, now, wall_ms);
        }
    }
    pub(super) fn prepare_action(
        &mut self,
        req: String,
        account: String,
        action: Action,
        now: u64,
    ) {
        self.prepare_action_at(req, account, action, now, now);
    }
    fn prepare_action_at(
        &mut self,
        req: String,
        account: String,
        action: Action,
        now: u64,
        wall_ms: u64,
    ) {
        if !is_pubkey(&account) {
            self.error(Some(req), "invalid-account");
            return;
        }
        if self.signing.len() >= 64
            || self.signing.contains_key(&req)
            || self.channel_pending.contains_key(&req)
            || self.emoji_pending.contains_key(&req)
        {
            self.error(Some(req), "action-limit-or-duplicate");
            return;
        }
        if matches!(action, Action::ChannelSave { id: None, .. })
            && self.channel_creates.len()
                + self.signing.values().filter(|s| s.event.kind == 40).count()
                >= 64
        {
            self.error(Some(req), "too-large");
            return;
        }
        if let Action::Publish { kind, tags, .. } = &action
            && kind == "calendar-rsvp"
            && self.rsvp_busy(&account, tags, now)
        {
            self.error(Some(req), "rsvp-pending");
            return;
        }
        match self.build(&account, action.clone(), now / 1000) {
            Ok((mut event, replaceable_base_id)) => {
                if event.kind == 1 {
                    event.created_at = wall_ms / 1000;
                }
                if event.kind == 1311 && !self.chat_room_open(&event.tags, &event.pubkey) {
                    self.error(Some(req), "not-found");
                    return;
                }
                if crate::kinds::policy(event.kind).serialized_write
                    && self
                        .signing
                        .values()
                        .any(|s| s.event.pubkey == account && s.event.kind == event.kind)
                {
                    let code = if event.kind == 0 {
                        "profile-edit-pending"
                    } else {
                        "list-edit-pending"
                    };
                    self.error(Some(req), code);
                    return;
                }
                let deadline = now + SIGN_MS;
                self.signing.insert(
                    req.clone(),
                    Signing {
                        event: event.clone(),
                        deadline,
                        replaceable_base_id,
                        follow_selection: match &action {
                            Action::FollowMany(selection) => Some(selection.clone()),
                            _ => None,
                        },
                        note_key: None,
                    },
                );
                self.outgoing.push(Output::Sign {
                    req,
                    event,
                    deadline,
                    publish: matches!(action, Action::Publish { .. }),
                });
            }
            Err("list-not-loaded")
                if matches!(
                    action,
                    Action::ChannelJoin { .. }
                        | Action::ChannelSave { id: None, .. }
                        | Action::Pin { .. }
                ) =>
            {
                self.defer_channel_action(req, account, action, now);
            }
            Err(code) => self.error(Some(req), code),
        }
    }
}
#[path = "commands_finish.rs"]
mod finish;

#[path = "commands_edit_list.rs"]
mod edit_list;

#[path = "commands_applet.rs"]
mod applet;

#[path = "commands_build.rs"]
mod build;

/// What a deferred list edit would be refused for at once, so it never waits only to be refused.
fn invalid_list_edit(action: &Action) -> Option<&'static str> {
    match action {
        Action::Follow { pubkey, .. } if !is_pubkey(pubkey) => Some("invalid-pubkey"),
        Action::Mute { kind, .. }
            if !matches!(kind.as_str(), "person" | "word" | "hashtag" | "thread") =>
        {
            Some("invalid-mute")
        }
        _ => None,
    }
}
#[path = "commands_follow_many.rs"]
mod follow_many;

impl Engine {
    fn finish_tags(&self, e: &mut UnsignedNostrEvent) -> Result<(), &'static str> {
        self.apply_client_tag(e);
        if crate::kinds::policy(e.kind).derived_tags {
            e.tags = lava89_protocol::content_derived_tags(&e.content, &[], &e.tags);
            if e.tags.len() > 1000 {
                return Err("event-too-large");
            }
        }
        Ok(())
    }
}
