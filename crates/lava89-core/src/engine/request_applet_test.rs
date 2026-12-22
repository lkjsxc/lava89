use super::super::*;
use crate::engine::{custom_feed, protocol::AppletRead};
use crate::store::Store;

#[test]
fn admitted_applet_heads_share_visible_priority_and_last_owner() {
    let store = Store::new(100);
    let mut network = Network::default();
    let now = 200_000;
    let relay = "wss://applet.test/";
    network.configure(vec![relay.into()], now);
    let q = Query {
        source: Source::Custom,
        filters: crate::engine::protocol::Filters {
            applet: Some(AppletRead {
                filter: Value::Null,
                filters: Some(vec![
                    json!({"kinds":[1], "#t":["test"], "limit":20}),
                    json!({"kinds":[35129], "authors":["a".repeat(64)], "limit":64}),
                ]),
                relays: vec![],
                events: true,
                manifests: false,
                finite: false,
            }),
            ..Default::default()
        },
        ..Default::default()
    };
    let heads = custom_feed::compile(&store, &q).branches;
    let wants = |owners: &[&str]| {
        owners
            .iter()
            .flat_map(|owner| {
                heads
                    .iter()
                    .map(|head| (owner.to_string(), head.filter.clone(), q.clone()))
            })
            .collect::<Vec<_>>()
    };
    network.focused_sub = Some("focused".into());
    network.plan(wants(&["focused", "other"]), &store, now);
    let admitted = |network: &Network, priority, purpose, owners| {
        let requests = network
            .requests
            .values()
            .filter(|r| {
                heads.iter().any(|head| {
                    crate::engine::filter_identity::canonical(head.filter.clone()) == r.page_filter
                })
            })
            .collect::<Vec<_>>();
        assert_eq!(requests.len(), 2);
        for r in requests {
            assert_eq!(
                (r.priority, r.purpose, r.members.len()),
                (priority, purpose, owners)
            );
        }
    };
    admitted(&network, 0, "focused", 2);
    network.focused_sub = None;
    network.plan(wants(&["other"]), &store, now + 1);
    admitted(&network, 1, "visible", 1);
    network.plan(vec![], &store, now + 2);
    assert!(network.requests.is_empty());
}
