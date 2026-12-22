use super::RelayEntry;
use serde::{Deserialize, Serialize};
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Action {
    Publish {
        kind: String,
        content: String,
        target: Option<String>,
        #[serde(default)]
        tags: Vec<Vec<String>>,
    },
    ChannelJoin {
        id: String,
        on: bool,
    },
    ChannelSave {
        id: Option<String>,
        channel: serde_json::Value,
    },
    Follow {
        pubkey: String,
        value: bool,
    },
    /// Add several people to the follow list in one signed edit.
    FollowMany(FollowSelection),
    Petname {
        pubkey: String,
        name: String,
    },
    Mute {
        kind: String,
        target: String,
        value: bool,
    },
    MutePrepared {
        base: Option<String>,
        tags: Vec<Vec<String>>,
        content: String,
    },
    Bookmark {
        id: String,
        value: bool,
    },
    Pin {
        id: String,
        value: bool,
    },
    EmojiEdit {
        change: super::super::emoji_edit::Change,
        on: bool,
    },
    EmojiSet {
        change: super::super::emoji_home::Mutation,
    },
    EmojiRetry {
        id: String,
    },
    #[serde(rename = "profile.save")]
    ProfileSave {
        content: String,
    },
    #[serde(rename = "relays.save")]
    RelaysSave {
        relays: Vec<RelayEntry>,
    },
    ServersSave {
        servers: Vec<String>,
    },
    Upload {
        url: String,
        bytes: Vec<u8>,
        mime: String,
    },
}

/// People to follow in one edit. From a pack, the selection is meaningful only
/// on the revision on which it was made. Without a pack (`address` and
/// `revision` both absent) the reader picked them from recovered list copies.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FollowSelection {
    pub address: Option<String>,
    pub revision: Option<String>,
    #[serde(deserialize_with = "selection_keys")]
    pub pubkeys: Vec<String>,
}

impl FollowSelection {
    pub(crate) fn validate(&self) -> Result<(), &'static str> {
        use super::super::follow_packs::{ADDRESS_BYTES, MEMBERS};
        let mut seen = std::collections::HashSet::new();
        let most = match (&self.address, &self.revision) {
            (Some(address), Some(revision))
                if address.len() <= ADDRESS_BYTES && lava89_protocol::is_event_id(revision) =>
            {
                MEMBERS
            }
            (None, None) => LIST,
            _ => return Err("rejected"),
        };
        if self.pubkeys.is_empty()
            || self.pubkeys.len() > most
            || self
                .pubkeys
                .iter()
                .any(|p| !lava89_protocol::is_pubkey(p) || !seen.insert(p))
        {
            return Err("rejected");
        }
        Ok(())
    }
}

/// People in the longest list a recovery reads (`follow_recovery`).
const LIST: usize = 4096;

fn selection_keys<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Vec<String>, D::Error> {
    use serde::de::{Error, SeqAccess, Visitor};
    struct Keys;
    impl<'de> Visitor<'de> for Keys {
        type Value = Vec<String>;
        fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
            f.write_str("at most 4096 public keys")
        }
        fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Self::Value, A::Error> {
            if seq.size_hint().is_some_and(|n| n > LIST) {
                return Err(A::Error::custom("too-large"));
            }
            let mut keys = vec![];
            while let Some(key) = seq.next_element::<String>()? {
                if keys.len() == LIST || !lava89_protocol::is_pubkey(&key) {
                    return Err(A::Error::custom("rejected"));
                }
                keys.push(key);
            }
            Ok(keys)
        }
    }
    d.deserialize_seq(Keys)
}
