//! Applet subscriptions enter the same read planner as custom feeds.
use super::{Branch, MAX_BYTES, MAX_RELAYS, Plan};
use crate::engine::protocol::AppletRead;
use lkjstr_protocol::{NostrEvent, parse_filter_value};

pub(in crate::engine) fn public_kind(kind: u64) -> bool {
    crate::kinds::policy(kind).public_reference && !matches!(kind, 30024 | 10050 | 10051)
}

pub(in crate::engine) fn raw(event: &NostrEvent) -> bool {
    public_kind(event.kind)
        // Public and private sections may coexist in a list event.
        && !crate::kinds::is_public_list(event.kind)
        && !event.tags.iter().any(|tag| tag.first().is_some_and(|key| key == "content-warning"))
}

pub(super) fn plan(read: &AppletRead) -> Plan {
    let parse = || {
        if read.filter.to_string().len() > MAX_BYTES {
            return None;
        }
        let mut filter = parse_filter_value(&read.filter)?;
        if filter
            .kinds
            .iter()
            .flatten()
            .any(|kind| !public_kind(*kind))
        {
            return None;
        }
        filter.limit = Some(filter.limit.unwrap_or(50).clamp(1, 100));
        let relays = if read.relays.is_empty() {
            None
        } else {
            if read.relays.len() > MAX_RELAYS {
                return None;
            }
            Some(
                read.relays
                    .iter()
                    .map(|relay| super::super::settings::strict_relay(relay))
                    .collect::<Option<Vec<_>>>()?,
            )
        };
        let mut branch = Branch::new(filter);
        branch.relays = relays;
        Some(branch)
    };
    match parse() {
        Some(branch) => Plan {
            branches: vec![branch],
            ..Plan::default()
        },
        None => Plan {
            error: Some("invalid"),
            ..Plan::default()
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn compiles_public_selector_and_refuses_private_kinds() {
        let read = |filter| AppletRead {
            filter,
            relays: vec![],
            events: true,
        };
        let plan = plan(&read(json!({"kinds":[1], "#t":["nostr"], "limit":200})));
        assert_eq!(plan.branches[0].filter.limit, Some(100));
        assert_eq!(plan.branches[0].filter.tags["t"], ["nostr"]);
        assert!(
            super::plan(&read(json!({"kinds":[1, 1059]})))
                .error
                .is_some()
        );
    }
}
