//! Applet subscriptions enter the same read planner as custom feeds.
use super::{Branch, MAX_BYTES, Plan};
use crate::engine::protocol::AppletRead;
use lava89_protocol::{NostrEvent, parse_filter_value};

// Sandbox overrides have their own admission policy, independent of user feeds.
const MAX_RELAYS: usize = 8;

pub(in crate::engine) fn public_kind(kind: u64) -> bool {
    crate::kinds::policy(kind).public_reference && !matches!(kind, 30024 | 10050 | 10051)
}

/// A kind an applet may publish. An RSVP is made only by `calendar-rsvp`,
/// which owns its tags and base.
pub(in crate::engine) fn publishable(kind: u64) -> bool {
    kind != crate::engine::calendar_events::rsvp::KIND && public_kind(kind)
}

pub(in crate::engine) fn raw(event: &NostrEvent) -> bool {
    public_kind(event.kind)
        // Public and private sections may coexist in a list event.
        && !crate::kinds::is_public_list(event.kind)
        && !event.tags.iter().any(|tag| tag.first().is_some_and(|key| key == "content-warning"))
}

pub(super) fn plan(read: &AppletRead) -> Plan {
    let parse = || {
        let filters = match &read.filters {
            Some(filters) if read.filter.is_null() && (1..=4).contains(&filters.len()) => filters,
            Some(_) => return None,
            None => std::slice::from_ref(&read.filter),
        };
        if filters
            .iter()
            .map(|filter| filter.to_string().len())
            .sum::<usize>()
            > MAX_BYTES
        {
            return None;
        }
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
        filters
            .iter()
            .map(|value| {
                let mut filter = parse_filter_value(value)?;
                if filter
                    .kinds
                    .iter()
                    .flatten()
                    .any(|kind| !public_kind(*kind))
                {
                    return None;
                }
                filter.limit = Some(filter.limit.unwrap_or(50).clamp(1, 100));
                let mut branch = Branch::new(filter);
                branch.relays = relays.clone();
                Some(branch)
            })
            .collect::<Option<Vec<_>>>()
    };
    match parse() {
        Some(branches) => Plan {
            branches,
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
            filters: None,
            relays: vec![],
            events: true,
            manifests: false,
            finite: false,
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

    #[test]
    fn compiles_multiple_filters_under_one_subscription() {
        let mut read = AppletRead {
            filter: serde_json::Value::Null,
            filters: Some(vec![json!({"kinds":[1]}), json!({"kinds":[30023]})]),
            relays: vec![],
            events: true,
            manifests: false,
            finite: false,
        };
        assert_eq!(plan(&read).branches.len(), 2);
        read.filters = Some(vec![json!({"kinds":[1]}); 5]);
        assert!(plan(&read).error.is_some());
    }
}
