use super::{Engine, Source, requests};
use crate::engine::protocol::{Input, Query};
use lava89_protocol::{EventTemplate, finalize_event, generate_secret_key};

#[test]
fn following_author_and_quote_demand_share_the_retained_window() {
    let owner = generate_secret_key();
    let mut engine = Engine::new();
    let make = |created_at, mention: &str, quote: &str| {
        finalize_event(
            &EventTemplate {
                pubkey: None,
                created_at,
                kind: 1,
                content: "Signed row".into(),
                tags: vec![
                    vec!["p".into(), mention.repeat(64)],
                    vec!["q".into(), quote.repeat(64)],
                ],
            },
            &owner,
        )
        .unwrap_or_else(|_| unreachable!())
    };
    let recent = make(12, "a", "b");
    let older = make(8, "c", "d");
    let account = recent.pubkey.clone();
    engine.store.insert(recent, None);
    engine.store.insert(older, None);
    engine.input(
        Input::Open {
            sub: "following".into(),
            query: Query {
                source: Source::Home,
                account: Some(account),
                ..Default::default()
            },
        },
        20_000,
    );
    let view = engine
        .views
        .get_mut("following")
        .unwrap_or_else(|| unreachable!());
    view.history_horizon = Some(10);
    let demand = requests(
        &engine.store,
        &engine.network,
        view,
        false,
        &engine.private_lists,
        &mut crate::engine::weights::PlanWeights::new(&engine.store, &engine.private_lists),
        20_001,
    );
    let authors = demand.following_authors.unwrap_or_default();
    assert!(authors.contains_key(&"a".repeat(64)));
    assert!(!authors.contains_key(&"c".repeat(64)));
    let ids: Vec<_> = demand
        .filters
        .into_iter()
        .flat_map(|f| f.ids.into_iter().flatten())
        .collect();
    assert!(ids.contains(&"b".repeat(64)));
    assert!(!ids.contains(&"d".repeat(64)));
}
