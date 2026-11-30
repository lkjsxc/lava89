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
