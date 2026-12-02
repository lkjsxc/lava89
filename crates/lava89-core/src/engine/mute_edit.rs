//! Lossless NIP-51 kind 10000 edits. Only the edited member changes; opaque
//! tags and unmodified ciphertext are retained. The host encrypts to self.
use super::Engine;
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::BTreeSet;

#[derive(Clone, Copy, Debug, Eq, PartialEq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Visibility {
    Public,
    Private,
}
#[derive(Debug, Deserialize)]
pub struct Edit {
    pub target: super::wire::actions::MuteTarget,
    pub on: bool,
    pub visibility: Option<Visibility>,
}
pub struct Plan {
    pub base: Option<String>,
    pub public: Vec<Vec<String>>,
    pub private: Vec<Vec<String>>,
    pub content: String,
    pub encrypt: bool,
    pub changed: bool,
}
fn same(tag: &[String], key: &str, value: &str) -> bool {
    tag.first().is_some_and(|v| v == key) && tag.get(1).is_some_and(|v| v == value)
}
impl Edit {
    fn member(&self) -> (&str, &str) {
        use super::wire::actions::MuteTarget::*;
        match &self.target {
            Person { pubkey } => ("p", pubkey),
            Word { word } => ("word", word),
            Hashtag { tag } => ("t", tag),
            Thread { id } => ("e", id),
        }
    }
}
pub fn edit(
    public: Vec<Vec<String>>,
    private: Vec<Vec<String>>,
    content: String,
    edits: &[Edit],
) -> Result<Plan, &'static str> {
    if edits.is_empty() || edits.len() > 64 {
        return Err("too-large");
    }
    let mut plan = Plan {
        base: None,
        public: public.clone(),
        private: private.clone(),
        content,
        encrypt: false,
        changed: false,
    };
    for edit in edits {
        let (key, value) = edit.member();
        if value.is_empty()
            || value.len() > 4096
            || (matches!(key, "p" | "e") && !lava89_protocol::is_event_id(value))
        {
            return Err("rejected");
        }
        let public_matches = plan.public.iter().any(|t| same(t, key, value));
        let private_matches = plan.private.iter().any(|t| same(t, key, value));
        // Legacy enable is idempotent and never changes existing visibility.
        let visibility = edit
            .visibility
            .unwrap_or(if private_matches && !public_matches {
                Visibility::Private
            } else {
                Visibility::Public
            });
        if edit.on && edit.visibility.is_none() && (public_matches || private_matches) {
            continue;
        }
        if edit.on
            && match visibility {
                Visibility::Public => public_matches && !private_matches,
                Visibility::Private => private_matches && !public_matches,
            }
        {
            continue;
        }
        // Moving a member keeps its original auxiliary tag fields, including
        // relay hints. Other members (including unknown tags) keep their order.
        let moved = plan
            .public
            .iter()
            .chain(&plan.private)
            .filter(|t| same(t, key, value))
            .cloned()
            .collect::<Vec<_>>();
        plan.public.retain(|t| !same(t, key, value));
        plan.private.retain(|t| !same(t, key, value));
        if edit.on {
            let dest = match visibility {
                Visibility::Public => &mut plan.public,
                Visibility::Private => &mut plan.private,
            };
            if moved.is_empty() {
                dest.push(vec![key.into(), value.into()]);
            } else {
                for tag in moved {
                    if !dest.contains(&tag) {
                        dest.push(tag);
                    }
                }
            }
        }
    }
    plan.encrypt = plan.private != private;
    plan.changed = plan.encrypt || plan.public != public;
    if plan.public.len() > 8192 || plan.private.len() > 8192 {
        return Err("too-large");
    }
    if plan.encrypt {
        let text = serde_json::to_string(&plan.private).map_err(|_| "too-large")?;
        lava89_nips::list_read::entries(&text).map_err(|_| "too-large")?;
    }
    Ok(plan)
}
impl Engine {
    pub fn mute_signing(&self, account: &str) -> bool {
        self.signing
            .values()
            .any(|s| s.event.kind == 10000 && s.event.pubkey == account)
    }
    pub fn mute_plan(
        &self,
        account: &str,
        edits: &[Edit],
        decrypted: Option<Vec<Vec<String>>>,
    ) -> Result<Plan, &'static str> {
        let previous = self.store.replaceable(account, 10000);
        if previous.is_none() && !self.network.list_loaded(&self.store, account, 10000) {
            return Err("list-not-loaded");
        }
        let (public, private, content) = if let Some(event) = &previous {
            let private = if event.content.is_empty() {
                vec![]
            } else {
                decrypted
                    .or_else(|| self.private_lists.get(&event.id).cloned())
                    .ok_or("private-list-edit-unsupported")?
            };
            (event.tags.clone(), private, event.content.clone())
        } else {
            (vec![], vec![], String::new())
        };
        let mut plan = edit(public, private, content, edits)?;
        plan.base = previous.map(|e| e.id.clone());
        Ok(plan)
    }
    pub(super) fn mute_rows(&self, account: &str) -> Vec<Value> {
        let Some(event) = self.store.replaceable(account, 10000) else {
            return vec![];
        };
        let mut seen = BTreeSet::new();
        let mut rows = vec![];
        for (visibility, tags) in [
            ("public", event.tags.as_slice()),
            (
                "private",
                self.private_lists
                    .get(&event.id)
                    .map_or(&[][..], Vec::as_slice),
            ),
        ] {
            for tag in tags {
                let (Some(k), Some(value)) = (tag.first(), tag.get(1)) else {
                    continue;
                };
                let target = match k.as_str() {
                    "p" => json!({"k":"person","pubkey":value}),
                    "word" => json!({"k":"word","word":value}),
                    "t" => json!({"k":"hashtag","tag":value}),
                    "e" => json!({"k":"thread","id":value}),
                    _ => continue,
                };
                if !seen.insert((visibility, k, value)) {
                    continue;
                }
                let key = if visibility == "public"
                    || !event.tags.iter().any(|tag| same(tag, k, value))
                {
                    format!("mute:{k}:{value}")
                } else {
                    format!("mute:private:{k}:{value}")
                };
                let mut row =
                    json!({"kind":"mute","key":key,"target":target,"visibility":visibility});
                if k == "p" {
                    row["author"] =
                        super::wire::note::author(&super::rows::author(&self.store, value));
                }
                rows.push(row);
            }
        }
        rows
    }
}
