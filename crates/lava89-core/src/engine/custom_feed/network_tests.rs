use super::{runtime, tests::query};
use crate::{
    engine::{network::Network, settings::PrivateLists},
    store::Store,
};
use serde_json::json;

#[test]
fn a_custom_search_waits_for_nip50_and_releases_the_explicit_reader() {
    let mut network = Network::default();
    let eligible = "wss://search.example/";
    let unidentified = "wss://other.example/";
    let configured = "wss://configured.example/";
    network.configure(vec![configured.into()], 1000);
    network.relay_information(configured, r#"{"supported_nips":[1,50]}"#);
    let store = Store::new(100);
    let private = PrivateLists::default();
    let query = query(json!([
        "intersection",
        ["search", "first"],
        ["relay", eligible, unidentified]
    ]));
    let plan = super::compile(&store, &query);
    let branch = &plan.branches[0];
    let mut asked = query.clone();
    asked.filters.custom_relays = branch.relays.clone();
    let wants = || vec![("preview".into(), branch.filter.clone(), asked.clone())];

    network.plan_with_lists(wants(), &store, &private, 1000);
    assert!(
        network
            .requests
            .values()
            .all(|request| !request.members.contains("preview"))
    );
    assert_eq!(
        runtime::notices(&store, &network, &query),
        ["search-relays"]
    );

    network.relay_information(eligible, r#"{"supported_nips":[1,50]}"#);
    network.relay_information(unidentified, r#"{"supported_nips":[1]}"#);
    network.plan_with_lists(wants(), &store, &private, 1050);
    let requests: Vec<_> = network
        .requests
        .values()
        .filter(|request| request.members.contains("preview"))
        .collect();
    assert_eq!(requests.len(), 1);
    assert_eq!(requests[0].relay, eligible);
    assert_eq!(requests[0].filter.search.as_deref(), Some("first"));
    assert!(runtime::notices(&store, &network, &query).is_empty());

    network.plan_with_lists(vec![], &store, &private, 1100);
    assert!(
        network
            .requests
            .values()
            .all(|request| !request.members.contains("preview"))
    );
    assert!(network.custom_readers.is_empty());
}

#[test]
fn custom_feed_share_address_keeps_only_accepted_publication_routes() {
    use crate::engine::{
        Engine,
        protocol::{Delivery, Output},
    };
    use lava89_protocol::{NostrEntity, decode_nip19};

    let accepted = "wss://accepted.example/";
    let declined = "wss://declined.example/";
    let mut engine = Engine::new();
    let event = super::tests::event(
        1,
        2,
        super::catalog::KIND,
        vec![
            vec!["d".into(), "test".into()],
            vec!["title".into(), "Test".into()],
            vec!["feed".into(), r#"["kind",1]"#.into()],
        ],
    );
    let id = event.id.clone();
    engine.store.insert_deferred(event.clone(), None);
    engine.outgoing.push(Output::Result {
        req: "publish".into(),
        id: Some(id),
        deliveries: vec![
            Delivery {
                relay: accepted.into(),
                state: "accepted".into(),
                message: None,
            },
            Delivery {
                relay: declined.into(),
                state: "rejected".into(),
                message: None,
            },
        ],
        error: None,
    });
    engine.drain();
    let pointer = super::catalog::row(&event, &engine.store)
        .and_then(|row| row["address"].as_str().and_then(decode_nip19));
    assert!(matches!(
        pointer,
        Some(NostrEntity::Naddr(pointer)) if pointer.relays == Some(vec![accepted.into()])
    ));
}

#[test]
fn exact_address_and_missing_id_finish_at_relay_end() -> Result<(), Box<dyn std::error::Error>> {
    use crate::engine::{Engine, network::Effect, protocol::Input, wire::RelayConfig};
    use lava89_protocol::{
        EventTemplate, finalize_event, generate_secret_key, matches_filter, parse_filter_value,
    };
    let relay = "wss://reader.example/";
    let article = finalize_event(
        &EventTemplate {
            pubkey: None,
            created_at: 100,
            kind: 30023,
            tags: vec![vec!["d".into(), "a".into()]],
            content: "article".into(),
        },
        &generate_secret_key(),
    )
    .map_err(|_| "signed fixture")?;
    let mut engine = Engine::new();
    let config = RelayConfig {
        url: relay.into(),
        read: true,
        write: false,
        search: false,
    };
    assert!(engine.configure_relays(vec![config], 0).is_ok());
    let feed = json!(["address", format!("30023:{}:a", article.pubkey)]);
    let sub = "feed".into();
    engine.input(
        Input::Open {
            sub,
            query: query(feed),
        },
        0,
    );
    engine.input(
        Input::Open {
            sub: "missing".into(),
            query: query(json!(["id", "f".repeat(64)])),
        },
        0,
    );
    for now in (150..6000).step_by(150) {
        for effect in engine.network.drain_effects() {
            let Effect::Send(_, text) = effect else {
                engine.network.connected(relay, now);
                continue;
            };
            let frame: serde_json::Value = serde_json::from_str(&text)?;
            if frame[0] != "REQ" {
                continue;
            }
            let filters = frame.as_array().into_iter().flatten().skip(2);
            if filters
                .filter_map(parse_filter_value)
                .any(|filter| matches_filter(&article, &filter))
            {
                let message = json!(["EVENT", frame[1], article]).to_string();
                if let Some(event) = engine.network.message(relay, &message, now) {
                    engine.enqueue(relay.into(), event);
                }
            }
            let end = json!(["EOSE", frame[1]]).to_string();
            engine.network.message(relay, &end, now);
        }
        engine.tick(now);
    }
    let view = &engine.views["feed"];
    assert_eq!(view.rows.len(), 1);
    assert!(view.at_bottom);
    assert!(engine.views["missing"].rows.is_empty());
    assert!(engine.views["missing"].at_bottom);
    Ok(())
}
