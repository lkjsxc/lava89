#![allow(clippy::expect_used)]
use super::super::*;
use crate::store::Store;

const R: &str = "wss://reference.test/";
const NOW: u64 = 200_000;

fn frames(n: &mut Network) -> Vec<Value> {
    n.drain_effects()
        .into_iter()
        .filter_map(|effect| match effect {
            Effect::Send(_, text) => Some(serde_json::from_str(&text).expect("frame")),
            _ => None,
        })
        .collect()
}

fn contains_id(frame: &Value, id: &str) -> bool {
    frame[0] == "REQ"
        && frame.as_array().expect("frame")[2..].iter().any(|filter| {
            filter["ids"]
                .as_array()
                .is_some_and(|ids| ids.iter().any(|v| v == id))
        })
}

#[test]
fn visible_reference_beats_routine_account_hydration_without_bypassing_spacing() {
    for source in [Source::Global, Source::Notifications, Source::Home] {
        let store = Store::new(100);
        let account = "a".repeat(64);
        let id = "b".repeat(64);
        let query = Query {
            source: source.clone(),
            account: Some(account.clone()),
            ..Default::default()
        };
        let head = crate::engine::query::filter(&store, &query);
        let mut wants = vec![("feed".into(), head, query.clone())];
        for kind in [10000, 10002, 10003, 10030, 10063] {
            wants.push((
                "~account-discovery".into(),
                NostrFilter {
                    kinds: Some(vec![kind]),
                    authors: Some(vec![account.clone()]),
                    limit: Some(1),
                    ..Default::default()
                },
                query.clone(),
            ));
        }
        let reference = NostrFilter {
            ids: Some(vec![id.clone()]),
            limit: Some(1),
            ..Default::default()
        };
        wants.push(("feed".into(), reference.clone(), query.clone()));
        wants.push(("other".into(), reference, query));
        let mut n = Network::default();
        n.configure(vec![R.into()], NOW);
        n.focused_sub = Some("feed".into());
        n.plan(wants, &store, NOW);
        n.connected(R, NOW + 60);
        let initial = frames(&mut n);
        assert!(
            !initial.iter().any(|f| contains_id(f, &id)),
            "head retains precedence"
        );
        assert!(initial.iter().any(|f| f[0] == "REQ"));
        n.tick(NOW + 159);
        assert!(
            !frames(&mut n).iter().any(|f| contains_id(f, &id)),
            "spacing preserved"
        );
        n.tick(NOW + 160);
        let next = frames(&mut n);
        assert_eq!(
            next.iter().filter(|f| contains_id(f, &id)).count(),
            1,
            "{source:?}: {next:?}"
        );
        let request = n
            .requests
            .values()
            .find(|r| r.filter.ids.as_deref() == Some(std::slice::from_ref(&id)))
            .expect("reference");
        assert_eq!((request.priority, request.purpose), (1, "hydration"));
        assert_eq!(request.members.len(), 2);
        n.plan(vec![], &store, NOW + 161);
        assert!(n.requests.values().all(|r| r.filter.ids.is_none()));
    }
}
