//! NIP-28 policy over the bounded event store; no independent event collection.
use crate::store::{Event, Store};
use lava89_protocol::{NostrEntity, NostrFilter, decode_nip19, is_event_id, tags::tag_values};
use serde_json::{Value, json};
pub fn reference(raw: &str) -> Option<(String, Vec<String>)> {
    let raw = raw.trim().strip_prefix("nostr:").unwrap_or(raw.trim());
    if is_event_id(raw) {
        return Some((raw.into(), vec![]));
    }
    match decode_nip19(raw)? {
        NostrEntity::Note(id) => Some((id, vec![])),
        NostrEntity::Nevent(p) => Some((
            p.id,
            p.relays
                .unwrap_or_default()
                .into_iter()
                .filter_map(|u| super::settings::strict_relay(&u))
                .take(8)
                .collect(),
        )),
        _ => None,
    }
}
pub fn joined(store: &Store, account: Option<&str>) -> Vec<String> {
    account
        .and_then(|a| store.replaceable(a, 10005))
        .map(|e| {
            tag_values(&e, "e")
                .into_iter()
                .filter(|id| is_event_id(id))
                .collect()
        })
        .unwrap_or_default()
}
/// Latest valid creator update wins; event-id ascending breaks timestamp ties.
pub fn metadata(store: &Store, id: &str) -> (Value, Option<Event>) {
    let Some(creation) = store.get(id).filter(|e| e.kind == 40) else {
        return (json!({}), None);
    };
    let data = store
        .referencing(id)
        .into_iter()
        .filter(|e| {
            e.kind == 41
                && e.pubkey == creation.pubkey
                && tag_values(e, "e").first().is_some_and(|v| v == id)
        })
        .filter_map(|e| {
            let value: Value = serde_json::from_str(&e.content).ok()?;
            value.is_object().then_some((e, value))
        })
        .max_by(|(a, _), (b, _)| {
            a.created_at
                .cmp(&b.created_at)
                .then_with(|| b.id.cmp(&a.id))
        })
        .map(|(_, value)| value)
        .or_else(|| {
            serde_json::from_str(&creation.content)
                .ok()
                .filter(Value::is_object)
        })
        .unwrap_or_else(|| json!({}));
    (data, Some(creation))
}
pub fn messages(store: &Store, id: &str) -> Vec<Event> {
    let mut events = store
        .referencing(id)
        .into_iter()
        .filter(|e| lava89_protocol::channel_id(e).as_deref() == Some(id))
        .collect::<Vec<_>>();
    events.sort_by(|a, b| (b.created_at, &b.id).cmp(&(a.created_at, &a.id)));
    events
}
pub fn relays(store: &Store, id: &str) -> Vec<String> {
    let (data, creation) = metadata(store, id);
    let mut urls = store
        .seen_on(id)
        .iter()
        .filter_map(|url| super::settings::strict_relay(url))
        .collect::<Vec<_>>();
    for value in [
        Some(data),
        creation.and_then(|e| serde_json::from_str(&e.content).ok()),
    ]
    .into_iter()
    .flatten()
    {
        urls.extend(
            value["relays"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|v| v.as_str())
                .filter_map(super::settings::strict_relay),
        );
    }
    urls.sort();
    urls.dedup();
    urls.truncate(8);
    urls
}
pub(super) fn wants(store: &Store, q: &super::Query) -> Vec<NostrFilter> {
    use super::protocol::Source;
    if !matches!(q.source, Source::Channels | Source::Channel) {
        return vec![];
    }
    let mut ids = if let Some(id) = &q.target
        && q.source == Source::Channels
    {
        vec![id.clone()]
    } else {
        joined(store, q.account.as_deref())
            .into_iter()
            .chain(
                store
                    .feed(&crate::store::Query {
                        kinds: vec![40, 41],
                        limit: store.len(),
                        ..Default::default()
                    })
                    .iter()
                    .filter_map(|e| {
                        if e.kind == 40 {
                            Some(e.id.clone())
                        } else {
                            tag_values(e, "e").into_iter().find(|id| is_event_id(id))
                        }
                    }),
            )
            .collect()
    };
    ids.sort();
    ids.dedup();
    if let Some(target) = &q.target
        && !ids.contains(target)
    {
        ids.push(target.clone());
    }
    let mut out = vec![];
    if q.source == Source::Channels && q.target.is_none() {
        out.push(NostrFilter {
            kinds: Some(vec![41]),
            limit: Some(100),
            ..Default::default()
        });
    }
    if let Some(account) = &q.account {
        out.push(NostrFilter {
            authors: Some(vec![account.clone()]),
            kinds: Some(vec![10005]),
            limit: Some(1),
            ..Default::default()
        });
    }
    for ids in ids.chunks(120) {
        let missing: Vec<_> = ids
            .iter()
            .filter(|id| store.get(id).is_none())
            .cloned()
            .collect();
        if !missing.is_empty() {
            out.push(NostrFilter {
                ids: Some(missing),
                limit: Some(120),
                ..Default::default()
            });
        }
        // Metadata must not compete with newer messages for a relay's limit.
        for kind in [41, 42] {
            let mut f = NostrFilter {
                kinds: Some(vec![kind]),
                limit: Some(200),
                ..Default::default()
            };
            f.tags.insert("e".into(), ids.to_vec());
            out.push(f);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn opened_channel_keeps_all_joined_members_and_target() {
        let mut store = Store::with_caps(2000, 2000);
        let owner = "a".repeat(64);
        let target = "f".repeat(64);
        let tags = (0..1200)
            .map(|i| vec!["e".into(), format!("{i:064x}")])
            .collect();
        store.insert(
            lava89_protocol::NostrEvent {
                id: "b".repeat(64),
                pubkey: owner.clone(),
                kind: 10005,
                created_at: 1,
                content: String::new(),
                tags,
                sig: "0".repeat(128),
            },
            None,
        );
        let q = super::super::Query {
            source: super::super::protocol::Source::Channel,
            account: Some(owner),
            target: Some(target.clone()),
            ..Default::default()
        };
        let filters = wants(&store, &q);
        let creations: Vec<_> = filters
            .iter()
            .filter_map(|f| f.ids.as_ref())
            .flatten()
            .collect();
        assert_eq!(creations.len(), 1201);
        assert!(creations.contains(&&target));
        assert!(filters.iter().any(|f| f.kinds.as_deref() == Some(&[41])
            && f.tags.get("e").is_some_and(|ids| ids.contains(&target))));
    }
}
