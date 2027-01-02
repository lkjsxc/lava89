use super::{
    Builder, MAX_WANTS, Nodes,
    leaves::{authors, tag},
};
use lava89_nips::address::Coordinate;
use lava89_protocol::{NostrEntity, NostrFilter, decode_nip19, is_pubkey, tags::tag_values};
use serde_json::Value;

impl Builder<'_> {
    pub(super) fn lists(&mut self, args: &[Value]) -> Nodes {
        let mut matching = Vec::new();
        let mut supported = args.is_empty();
        for arg in args {
            let entry = arg.as_object().ok_or("invalid")?;
            if entry.contains_key("mappings") {
                self.unsupported("list-mappings")?;
                continue;
            }
            let addresses = entry
                .get("addresses")
                .and_then(Value::as_array)
                .ok_or("invalid")?;
            supported |= addresses.is_empty();
            for raw in addresses {
                let coordinate = coordinate(raw.as_str().ok_or("invalid")?)?;
                if !matches!(coordinate.kind, 30000 | 30015 | 10015) {
                    self.unsupported("list-kind")?;
                    continue;
                }
                supported = true;
                let filter = address_filter(&coordinate);
                if !self.plan.lists.contains(&filter) {
                    self.plan.lists.push(filter);
                }
                if self.plan.lists.len() > MAX_WANTS {
                    return Err("wants");
                }
                let Some(list) = self.store.addressed(&coordinate) else {
                    continue;
                };
                if coordinate.kind == 30000 {
                    matching.push(authors(
                        tag_values(&list, "p")
                            .into_iter()
                            .filter(|key| is_pubkey(key))
                            .collect(),
                    )?);
                } else {
                    let topics = tag_values(&list, "t");
                    if !topics.is_empty() {
                        matching.push(tag("t", topics));
                    }
                }
                if matching.len() > MAX_WANTS {
                    return Err("wants");
                }
            }
        }
        if supported {
            Ok(Some(matching))
        } else {
            Ok(None)
        }
    }
}

pub(super) fn coordinate(raw: &str) -> Result<Coordinate, &'static str> {
    if let Some(NostrEntity::Naddr(pointer)) =
        decode_nip19(raw.strip_prefix("nostr:").unwrap_or(raw))
    {
        return Coordinate::parse(&format!(
            "{}:{}:{}",
            pointer.kind, pointer.pubkey, pointer.identifier
        ))
        .map_err(|_| "invalid");
    }
    Coordinate::parse(raw).map_err(|_| "invalid")
}

pub(super) fn address_filter(coordinate: &Coordinate) -> NostrFilter {
    NostrFilter {
        authors: Some(vec![coordinate.pubkey.clone()]),
        kinds: Some(vec![u64::from(coordinate.kind)]),
        tags: if coordinate.kind >= 30000 {
            [("d".to_owned(), vec![coordinate.identifier.clone()])].into()
        } else {
            Default::default()
        },
        limit: Some(1),
        ..Default::default()
    }
}
