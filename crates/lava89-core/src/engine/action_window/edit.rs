use crate::engine::{
    emoji_edit,
    mute_edit::Edit as MuteEdit,
    wire::actions::{Action, Follow, FollowMany, MuteTarget, Publish},
};
use serde::Serialize;

#[derive(Clone)]
pub struct Edit {
    pub account: String,
    pub change: Change,
}

#[derive(Clone)]
pub enum Change {
    Follow {
        pubkey: String,
        on: bool,
    },
    /// People added in one edit, distinct, in the order given.
    FollowMany(crate::engine::protocol::FollowSelection),
    Mute(MuteEdit),
    Bookmark(String),
    Pin(String),
    Delete(String),
    Emoji {
        change: emoji_edit::Change,
        member: Vec<String>,
    },
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Label {
    pub verb: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub target: Option<String>,
}

impl Edit {
    pub fn read(action: &Action) -> Result<Option<Self>, &'static str> {
        let (account, change) = match action {
            Action::Follow(Follow {
                account,
                pubkey,
                on,
            }) => (
                account,
                Change::Follow {
                    pubkey: pubkey.clone(),
                    on: *on,
                },
            ),
            Action::FollowMany(edit) => {
                edit.selection.validate()?;
                (&edit.account, Change::FollowMany(edit.selection.clone()))
            }
            Action::Mute {
                account,
                target,
                on,
                visibility,
            } => (
                account,
                Change::Mute(MuteEdit {
                    target: target.clone(),
                    on: *on,
                    visibility: *visibility,
                }),
            ),
            Action::MuteEdit { account, edits } if edits.len() == 1 => {
                (account, Change::Mute(edits[0].clone()))
            }
            Action::Bookmark { account, id, .. } => (account, Change::Bookmark(id.clone())),
            Action::Pin { account, id, .. } => (account, Change::Pin(id.clone())),
            Action::Publish {
                account,
                what: Publish::Delete { id, of, .. },
            } if matches!(of.as_deref(), None | Some("note")) => {
                (account, Change::Delete(id.clone()))
            }
            Action::EmojiEdit {
                account, change, ..
            } => {
                let mut member = change.tag()?;
                member.truncate(if member.first().is_some_and(|kind| kind == "emoji") {
                    3
                } else {
                    2
                });
                (
                    account,
                    Change::Emoji {
                        change: change.clone(),
                        member,
                    },
                )
            }
            _ => return Ok(None),
        };
        if !lava89_protocol::is_pubkey(account) {
            return Err("invalid-account");
        }
        match &change {
            Change::Follow { pubkey, .. }
            | Change::Bookmark(pubkey)
            | Change::Pin(pubkey)
            | Change::Delete(pubkey)
                if !lava89_protocol::is_event_id(pubkey) =>
            {
                return Err("rejected");
            }
            Change::Mute(edit) => {
                let (kind, value) = edit.member();
                if value.is_empty()
                    || value.len() > 4096
                    || (matches!(kind, "p" | "e") && !lava89_protocol::is_event_id(value))
                {
                    return Err("rejected");
                }
            }
            _ => {}
        }
        Ok(Some(Self {
            account: account.clone(),
            change,
        }))
    }

    pub fn same_lane(&self, other: &Self) -> bool {
        self.account == other.account && self.kind() == other.kind() && self.kind() != 5
    }

    pub fn same_target(&self, other: &Self) -> bool {
        self.account == other.account
            && self.kind() == other.kind()
            && self.member() == other.member()
    }

    pub fn kind(&self) -> u64 {
        match self.change {
            Change::Follow { .. } | Change::FollowMany(_) => 3,
            Change::Delete(_) => 5,
            Change::Mute(_) => 10000,
            Change::Pin(_) => 10001,
            Change::Bookmark(_) => 10003,
            Change::Emoji { .. } => 10030,
        }
    }

    fn member(&self) -> Vec<String> {
        let (key, id) = match &self.change {
            Change::Follow { pubkey, .. } => ("p", pubkey.as_str()),
            Change::Mute(edit) => edit.member(),
            Change::Bookmark(id) | Change::Pin(id) | Change::Delete(id) => ("e", id.as_str()),
            Change::Emoji { member, .. } => return member.clone(),
            Change::FollowMany(keys) => {
                return std::iter::once("p".to_owned())
                    .chain(keys.pubkeys.iter().cloned())
                    .collect();
            }
        };
        vec![key.into(), id.into()]
    }

    pub fn action(&self) -> Action {
        let account = self.account.clone();
        match &self.change {
            Change::Follow { pubkey, on } => Action::Follow(Follow {
                account,
                pubkey: pubkey.clone(),
                on: *on,
            }),
            Change::FollowMany(keys) => Action::FollowMany(FollowMany {
                account,
                selection: keys.clone(),
            }),
            Change::Mute(edit) => Action::MuteEdit {
                account,
                edits: vec![edit.clone()],
            },
            Change::Bookmark(id) => Action::Bookmark {
                account,
                id: id.clone(),
                on: false,
            },
            Change::Pin(id) => Action::Pin {
                account,
                id: id.clone(),
                on: false,
            },
            Change::Delete(id) => Action::Publish {
                account,
                what: Publish::Delete {
                    id: id.clone(),
                    of: Some("note".into()),
                    emoji: None,
                    url: None,
                },
            },
            Change::Emoji { change, .. } => Action::EmojiEdit {
                account,
                change: change.clone(),
                on: false,
            },
        }
    }

    pub fn label(&self, display_name: impl Fn(&str) -> String) -> Label {
        let (verb, target) = match &self.change {
            Change::Follow { pubkey, on } => (
                if *on { "follow" } else { "unfollow" },
                Some(display_name(pubkey)),
            ),
            Change::FollowMany(keys) => ("followMany", Some(keys.pubkeys.len().to_string())),
            Change::Mute(edit) => (
                if edit.on { "mute" } else { "unmute" },
                Some(match &edit.target {
                    MuteTarget::Person { pubkey } => display_name(pubkey),
                    MuteTarget::Hashtag { tag } => format!("#{tag}"),
                    MuteTarget::Word { word } => word.clone(),
                    MuteTarget::Thread { .. } => String::new(),
                }),
            ),
            Change::Bookmark(_) => ("bookmark", None),
            Change::Pin(_) => ("unpin", None),
            Change::Delete(_) => ("delete", None),
            Change::Emoji { .. } => ("emoji", None),
        };
        Label { verb, target }
    }

    pub(super) fn removes(&self, tag: &[&str]) -> bool {
        matches!(
            self.change,
            Change::Bookmark(_) | Change::Pin(_) | Change::Emoji { .. }
        ) && {
            let member = self.member();
            tag.len() >= member.len() && member.iter().zip(tag).all(|(a, b)| a == b)
        }
    }

    pub(super) fn mute(&self) -> Option<&MuteEdit> {
        match &self.change {
            Change::Mute(edit) => Some(edit),
            _ => None,
        }
    }
}
