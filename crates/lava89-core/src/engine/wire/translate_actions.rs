//! Translate public mutations at the wire boundary.
use super::actions::{Action as A, MuteTarget};
use super::*;
use crate::engine::{Engine, protocol as p};
impl Session {
    pub(super) fn translated_action(
        &self,
        req: String,
        action: A,
        engine: &Engine,
    ) -> Result<Vec<p::Input>, (Option<String>, &'static str)> {
        let (account, action) = match action {
            A::Publish { account, what } => {
                let action = super::publish::publish(what, engine, &account)
                    .map_err(|e| (Some(req.clone()), e))?;
                (account, action)
            }
            A::Follow(edit) => (
                edit.account,
                p::Action::Follow {
                    pubkey: edit.pubkey,
                    value: edit.on,
                },
            ),
            A::FollowMany(edit) => (edit.account, p::Action::FollowMany(edit.selection)),
            A::Petname(edit) => (
                edit.account,
                p::Action::Petname {
                    pubkey: edit.pubkey,
                    name: edit.name,
                },
            ),
            A::Mute {
                account,
                target,
                on,
                visibility: _,
            } => {
                let (kind, target) = match target {
                    MuteTarget::Person { pubkey } => ("person", pubkey),
                    MuteTarget::Word { word } => ("word", word),
                    MuteTarget::Hashtag { tag } => ("hashtag", tag),
                    MuteTarget::Thread { id } => ("thread", id),
                };
                (
                    account,
                    p::Action::Mute {
                        kind: kind.into(),
                        target,
                        value: on,
                    },
                )
            }
            A::ChannelJoin { account, id, on } => (account, p::Action::ChannelJoin { id, on }),
            A::ChannelSave {
                account,
                id,
                channel,
            } => (account, p::Action::ChannelSave { id, channel }),
            A::Bookmark { account, id, on } => (account, p::Action::Bookmark { id, value: on }),
            A::Pin { account, id, on } => (account, p::Action::Pin { id, value: on }),
            A::EmojiSet(input) => (
                input.account,
                p::Action::EmojiSet {
                    change: input.change,
                },
            ),
            A::EmojiRetry { account, id } => (account, p::Action::EmojiRetry { id }),
            A::EmojiEdit {
                account,
                change,
                on,
            } => (account, p::Action::EmojiEdit { change, on }),
            A::ProfileSave { account, profile } => (
                account,
                p::Action::ProfileSave {
                    content: profile.to_string(),
                },
            ),
            A::RelaysSave { account, relays } => (
                account,
                p::Action::RelaysSave {
                    relays: relays
                        .into_iter()
                        .map(|r| p::RelayEntry {
                            url: r.url,
                            read: r.read,
                            write: r.write,
                        })
                        .collect(),
                },
            ),
            A::ServersSave { account, servers } => (account, p::Action::ServersSave { servers }),
            _ => return Err((Some(req), "unsupported")),
        };
        Ok(vec![p::Input::Action {
            req,
            account,
            action,
        }])
    }
}
