use super::lists::{address_filter, coordinate};
use super::{Branch, Builder, MAX_AUTHORS, MAX_RELAYS, MAX_WANTS, Nodes};
use lkjstr_protocol::{NostrFilter, is_event_id, is_pubkey};
use serde_json::Value;

impl Builder<'_> {
    pub(super) fn leaf(&mut self, kind: &str, args: &[Value]) -> Nodes {
        if args.is_empty() {
            return Ok(Some(vec![]));
        }
        let branches = match kind {
            "author" => vec![authors(strings(args, is_pubkey)?)?],
            "id" => vec![branch(NostrFilter {
                ids: Some(strings(args, is_event_id)?),
                ..Default::default()
            })],
            "kind" => vec![branch(NostrFilter {
                kinds: Some(
                    args.iter()
                        .map(|v| v.as_u64().filter(|kind| *kind <= 65535).ok_or("invalid"))
                        .collect::<Result<_, _>>()?,
                ),
                ..Default::default()
            })],
            "tag" => {
                let key = args[0]
                    .as_str()
                    .and_then(|key| key.strip_prefix('#'))
                    .filter(|key| key.len() == 1 && key.as_bytes()[0].is_ascii_alphabetic())
                    .ok_or("invalid")?;
                if args.len() == 1 {
                    return Ok(Some(vec![]));
                }
                vec![tag(key, strings(&args[1..], |_| true)?)]
            }
            "scope" => return self.scope(args),
            "address" => args
                .iter()
                .map(|arg| {
                    let coordinate = coordinate(arg.as_str().ok_or("invalid")?)?;
                    Ok::<_, &str>(branch(address_filter(&coordinate)))
                })
                .collect::<Result<_, _>>()?,
            "relay" => {
                let urls = strings(args, |_| true)?
                    .iter()
                    .map(|url| super::super::settings::strict_relay(url).ok_or("invalid"))
                    .collect::<Result<std::collections::BTreeSet<_>, _>>()?;
                if urls.len() > MAX_RELAYS {
                    return Err("relays");
                }
                vec![Branch {
                    relays: Some(urls.into_iter().collect()),
                    ..Branch::default()
                }]
            }
            "search" => strings(args, |value| !value.trim().is_empty())?
                .into_iter()
                .map(|query| {
                    branch(NostrFilter {
                        search: Some(query),
                        ..Default::default()
                    })
                })
                .collect(),
            "created_at" => args
                .iter()
                .map(|arg| self.created_at(arg))
                .collect::<Result<_, _>>()?,
            "list" => return self.lists(args),
            "global" => return Err("invalid"),
            "dvm" | "wot" | "label" => return self.unsupported(kind),
            _ => return self.unsupported("unknown"),
        };
        if branches.len() > MAX_WANTS {
            return Err("wants");
        }
        Ok(Some(branches))
    }

    fn scope(&mut self, args: &[Value]) -> Nodes {
        let mut keys = Vec::new();
        let mut supported = false;
        for scope in args {
            match scope.as_str() {
                Some("follows") => {
                    supported = true;
                    keys.extend(
                        self.owner
                            .and_then(|owner| self.store.follows(owner))
                            .unwrap_or_default(),
                    );
                }
                Some("self") => {
                    supported = true;
                    keys.extend(self.owner.map(str::to_owned));
                }
                Some("followers") => {
                    self.unsupported("followers")?;
                }
                Some("network") => {
                    self.unsupported("network")?;
                }
                _ => return Err("invalid"),
            }
        }
        if !supported {
            return Ok(None);
        }
        if self.owner.is_none() {
            self.plan.unsupported.insert("account".into());
        }
        Ok(Some(vec![authors(keys)?]))
    }

    fn created_at(&self, arg: &Value) -> Result<Branch, &'static str> {
        let object = arg.as_object().ok_or("invalid")?;
        let relative = object
            .get("relative")
            .map(|value| {
                strings(value.as_array().ok_or("invalid")?, |field| {
                    matches!(field, "since" | "until")
                })
            })
            .transpose()?
            .unwrap_or_default();
        let date = |field: &str| {
            object
                .get(field)
                .map(|value| {
                    if relative.iter().any(|relative| relative == field) {
                        let seconds = value.as_i64().ok_or("invalid")?;
                        return Ok(self.now.saturating_add_signed(seconds.saturating_neg()));
                    }
                    value.as_u64().ok_or("invalid")
                })
                .transpose()
        };
        Ok(branch(NostrFilter {
            since: date("since")?,
            until: date("until")?,
            ..Default::default()
        }))
    }
}

fn branch(filter: NostrFilter) -> Branch {
    Branch::new(filter)
}

pub(super) fn tag(key: &str, values: Vec<String>) -> Branch {
    branch(NostrFilter {
        tags: [(key.to_owned(), values)].into(),
        ..Default::default()
    })
}

pub(super) fn authors(mut keys: Vec<String>) -> Result<Branch, &'static str> {
    keys.sort_unstable();
    keys.dedup();
    if keys.len() > MAX_AUTHORS {
        return Err("authors");
    }
    Ok(branch(NostrFilter {
        authors: Some(keys),
        ..Default::default()
    }))
}

fn strings(args: &[Value], valid: impl Fn(&str) -> bool) -> Result<Vec<String>, &'static str> {
    args.iter()
        .map(|value| {
            value
                .as_str()
                .filter(|value| valid(value))
                .map(str::to_owned)
                .ok_or("invalid")
        })
        .collect()
}
