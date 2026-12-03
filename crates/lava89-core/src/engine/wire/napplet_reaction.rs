//! A napplet's reaction names the viewed event and its stable picks coordinate.
use super::activity_rows::napplet_targets::{Target, target};
use crate::engine::{Engine, protocol::Action};
use crate::napplet::Manifest;
use lava89_protocol::{
    CustomEmoji, NostrEvent, custom_emoji_reaction_shortcode, custom_emoji_tag_parts,
    parse_reaction,
};
use serde::Deserialize;
use serde_json::{Value, json};

#[derive(Debug, Deserialize)]
pub struct NappletTarget {
    pub id: String,
    pub kind: u64,
    pub author: String,
    pub address: Option<String>,
    // Built-in and already-running revisions may not be retained in the store.
    pub proof: Option<Value>,
}

impl NappletTarget {
    fn verify(&self, engine: &Engine) -> Result<(), &'static str> {
        let manifest = engine
            .store
            .get(&self.id)
            .and_then(|e| Manifest::from_verified(&e).ok())
            .or_else(|| {
                self.proof
                    .as_ref()
                    .and_then(|e| Manifest::verify_value(e).ok())
            });
        if let Some(m) = manifest {
            let expected = Target::of_manifest(&m);
            if m.id == self.id
                && m.kind == self.kind
                && m.author == self.author
                && match expected {
                    Target::Address(a) => self.address.as_ref() == Some(&a.to_string()),
                    Target::Event { .. } => self.address.is_none(),
                }
            {
                return Ok(());
            }
        } else if let Some(a) = engine.napplet_revision_address(&self.id)
            && a.pubkey == self.author
            && u64::from(a.kind) == self.kind
            && self.address.as_ref() == Some(&a.to_string())
        {
            return Ok(());
        }
        Err("not-found")
    }

    fn tags(self) -> Vec<Vec<String>> {
        let mut tags = vec![
            vec!["e".into(), self.id],
            vec!["p".into(), self.author],
            vec!["k".into(), self.kind.to_string()],
        ];
        if let Some(address) = self.address {
            tags.push(vec!["a".into(), address]);
        }
        tags
    }
}

pub(super) fn publish(
    engine: &Engine,
    target: NappletTarget,
    emoji: String,
    url: Option<String>,
    address: Option<String>,
) -> Result<Action, &'static str> {
    target.verify(engine)?;
    let mut tags = target.tags();
    if let Some(url) = url {
        let code = custom_emoji_reaction_shortcode(&emoji).ok_or("unsupported")?;
        let custom =
            CustomEmoji::from_parts(&code, &url, address.as_deref()).ok_or("unsupported")?;
        tags.push(custom_emoji_tag_parts(&custom));
    }
    Ok(Action::Publish {
        kind: "applet:7".into(),
        content: emoji,
        target: None,
        tags,
    })
}

pub(super) fn remove(
    engine: &Engine,
    account: &str,
    mut ids: Vec<String>,
) -> Result<Action, &'static str> {
    if ids.is_empty() || ids.len() > 100 {
        return Err("not-found");
    }
    ids.sort();
    ids.dedup();
    for id in &ids {
        let event = engine.store.get(id).ok_or("not-found")?;
        if event.pubkey != account || event.kind != 7 || target(engine, &event).is_none() {
            return Err("not-author");
        }
    }
    let id = ids.pop().ok_or("not-found")?;
    Ok(Action::Publish {
        kind: "delete".into(),
        content: String::new(),
        target: Some(id),
        tags: ids.into_iter().map(|id| vec!["e".into(), id]).collect(),
    })
}

// Do not make the UI parse or resolve reaction tags. The same target admission as
// followed picks projects the key and the custom emoji from verified events.
pub(super) fn row(engine: &Engine, event: &NostrEvent) -> Option<Value> {
    if event.kind != 7 {
        return None;
    }
    let key = target(engine, event)?.key();
    let custom = parse_reaction(event).emoji;
    let mut value = json!({"key": key, "id": event.id, "emoji": event.content});
    if let Some(emoji) = custom {
        value["url"] = json!(emoji.url);
        if let Some(address) = emoji.address {
            value["address"] = json!(address);
        }
    }
    Some(value)
}

#[cfg(test)]
mod tests {
    use super::*;
    use lava89_protocol::{EventTemplate, finalize_event, parse_secret_key_hex};

    fn signed(seed: u64, at: u64, kind: u64, content: &str, tags: Vec<Vec<String>>) -> NostrEvent {
        finalize_event(
            &EventTemplate {
                pubkey: None,
                created_at: at,
                kind,
                content: content.into(),
                tags,
            },
            &parse_secret_key_hex(&format!("{seed:064x}")).unwrap(),
        )
        .unwrap()
    }

    #[test]
    fn napplet_reaction_round_trips_revision_keys_and_deletes_only_own() {
        let mut engine = Engine::new();
        let mut reactions = Vec::new();
        for (kind, at) in [(35129, 10), (35129, 20), (15129, 30), (5129, 40)] {
            let mut tags = vec![vec!["x".into(), "a".repeat(64)]];
            let d = if kind == 35129 { "test:tool" } else { "" };
            if kind == 35129 {
                tags.push(vec!["d".into(), d.into()]);
            }
            let manifest = signed(6, at, kind, "Fixture", tags);
            let key = if kind == 5129 {
                manifest.id.clone()
            } else {
                format!("{kind}:{}:{d}", manifest.pubkey)
            };
            let target = NappletTarget {
                id: manifest.id.clone(),
                author: manifest.pubkey.clone(),
                kind,
                address: (kind != 5129).then(|| key.clone()),
                proof: Some(json!(manifest)),
            };
            let Action::Publish {
                tags,
                content,
                kind: publication,
                ..
            } = publish(
                &engine,
                target,
                ":wave:".into(),
                Some("https://example.com/wave.png".into()),
                None,
            )
            .unwrap()
            else {
                panic!("expected publication")
            };
            assert_eq!(publication, "applet:7");
            assert!(tags.contains(&vec!["e".into(), manifest.id.clone()]));
            assert!(tags.contains(&vec!["p".into(), manifest.pubkey.clone()]));
            assert!(tags.contains(&vec!["k".into(), kind.to_string()]));
            let act = signed(7, at + 1, 7, &content, tags);
            engine.store.insert(manifest, None);
            engine.store.insert(act.clone(), None);
            assert_eq!(row(&engine, &act).unwrap()["key"], key);
            assert_eq!(
                row(&engine, &act).unwrap()["url"],
                "https://example.com/wave.png"
            );
            reactions.push(act);
        }
        assert_eq!(
            row(&engine, &reactions[0]).unwrap()["key"],
            row(&engine, &reactions[1]).unwrap()["key"]
        );
        let ids = reactions[..2]
            .iter()
            .map(|r| r.id.clone())
            .collect::<Vec<_>>();
        assert!(remove(&engine, "not-the-author", ids.clone()).is_err());
        let Action::Publish {
            kind, target, tags, ..
        } = remove(&engine, &reactions[0].pubkey, ids.clone()).unwrap()
        else {
            panic!("expected deletion")
        };
        assert_eq!(kind, "delete");
        assert!(ids.contains(&target.unwrap()));
        assert_eq!(tags.len(), 1);
    }
}
