use super::{catalog, compile, runtime};
use crate::{
    engine::{
        Query,
        protocol::{Filters, Source},
    },
    store::Store,
};
use lava89_protocol::{NostrEntity, NostrEvent, decode_nip19};
use serde_json::{Value, json};

fn key(n: u64) -> String {
    format!("{n:064x}")
}

pub(super) fn query(feed: Value) -> Query {
    Query {
        source: Source::Custom,
        account: Some(key(1)),
        filters: Filters {
            custom_feed: Some(feed),
            custom_clock: Some(1000),
            ..Filters::default()
        },
        ..Query::default()
    }
}

pub(super) fn event(n: u64, author: u64, kind: u64, tags: Vec<Vec<String>>) -> NostrEvent {
    NostrEvent {
        id: key(n),
        pubkey: key(author),
        kind,
        tags,
        created_at: 900,
        content: "hello rust".into(),
        sig: "0".repeat(128),
    }
}

fn tag(name: &str, value: &str) -> Vec<String> {
    vec![name.to_owned(), value.to_owned()]
}

#[test]
fn nested_sets_apply_exclusions_and_report_unsupported_branches() {
    let mut store = Store::new(4096);
    for event in [
        event(10, 1, 3, vec![tag("p", &key(2))]),
        event(11, 2, 1, vec![tag("t", "rust"), tag("t", "nostr")]),
        event(12, 2, 1, vec![tag("t", "rust")]),
        event(13, 1, 30023, vec![tag("d", "article")]),
        event(14, 3, 1, vec![tag("t", "rust"), tag("t", "nostr")]),
        event(
            15,
            2,
            1,
            vec![tag("t", "rust"), tag("t", "nostr"), tag("t", "skip")],
        ),
    ] {
        store.insert_deferred(event, None);
    }
    let q = query(json!(["union",
        ["difference", ["intersection", ["scope", "follows"], ["tag", "#t", "rust"],
            ["tag", "#t", "nostr"], ["kind", 1, 6], ["wot", {"max": 0.5}]],
            ["tag", "#t", "skip"]],
        ["address", format!("30023:{}:article", key(1))],
        ["id", key(11)],
        ["intersection", ["scope", "self", "network"], ["kind", 30023]],
        ["dvm", {"kind": 5300}],
        ["label", {}],
    ]));
    let plan = compile(&store, &q);
    assert_eq!(plan.error, None);
    assert_eq!(plan.branches.len(), 4);
    assert_eq!(plan.branches[0].filter.authors, Some(vec![key(2)]));
    assert_eq!(plan.branches[0].filter.kinds, Some(vec![1, 6]));
    assert_eq!(
        plan.unsupported.into_iter().collect::<Vec<_>>(),
        ["dvm", "label", "network", "wot"]
    );
    let mut actual: Vec<_> = runtime::candidates(&store, &plan.branches)
        .into_iter()
        .map(|event| event.id.clone())
        .collect();
    actual.sort();
    assert_eq!(actual, [key(11), key(13)]);
}

#[test]
fn branches_bound_relay_search_date_and_author() {
    let mut store = Store::new(4096);
    let relay = "wss://relay.example.org/";
    store.insert_deferred(event(1, 2, 20, vec![]), Some(relay));
    store.insert_deferred(event(2, 2, 20, vec![]), Some("wss://elsewhere.example/"));
    let q = query(
        json!(["intersection", ["global"], ["author", key(2)], ["kind", 20],
        ["relay", relay], ["search", "hello", "no match"], ["created_at", {"since": 120, "relative": ["since"], "until": 950}]]),
    );
    let plan = compile(&store, &q);
    assert_eq!(plan.error, None);
    assert_eq!(plan.branches.len(), 2);
    assert_eq!(plan.branches[0].filter.since, Some(880));
    assert_eq!(plan.branches[0].filter.until, Some(950));
    assert_eq!(
        plan.branches[0].relays.as_deref(),
        Some(&[relay.to_owned()][..])
    );
    assert_eq!(
        runtime::candidates(&store, &plan.branches)
            .iter()
            .map(|e| e.id.clone())
            .collect::<Vec<_>>(),
        [key(1)]
    );
}

#[test]
fn list_reads_select_public_people_and_topics() {
    let mut store = Store::new(4096);
    let feeds = query(json!(["list", {"addresses": [
        format!("30000:{}:people", key(1)),
        format!("30015:{}:interests", key(1)),
        format!("10015:{}:", key(1))
    ]}]));
    let pending = compile(&store, &feeds);
    assert_eq!(pending.lists.len(), 3);
    assert!(pending.branches.is_empty());
    for list in [
        event(10, 1, 30000, vec![tag("d", "people"), tag("p", &key(2))]),
        event(11, 1, 30015, vec![tag("d", "interests"), tag("t", "rust")]),
        event(12, 1, 10015, vec![tag("t", "nostr")]),
    ] {
        store.insert_deferred(list, None);
    }
    let plan = compile(&store, &feeds);
    assert_eq!(plan.branches.len(), 3);
    assert_eq!(plan.branches[0].filter.authors, Some(vec![key(2)]));
    assert_eq!(plan.branches[1].filter.tags["t"], ["rust"]);
    assert_eq!(plan.branches[2].filter.tags["t"], ["nostr"]);
}

#[test]
fn a_list_naming_no_addresses_selects_nothing() {
    let mut store = Store::new(4096);
    store.insert_deferred(event(10, 2, 1, vec![]), None);
    for list in [json!(["list"]), json!(["list", {"addresses": []}])] {
        let plan = compile(&store, &query(json!(["intersection", list, ["kind", 1]])));
        assert_eq!(plan.error, None);
        assert!(runtime::candidates(&store, &plan.branches).is_empty());
    }
}

#[test]
fn rejects_exact_size_depth_node_want_author_and_relay_limits() {
    let mut store = Store::new(4096);
    let mut deep = json!(["global"]);
    for _ in 0..8 {
        deep = json!(["intersection", deep]);
    }
    let repeated = |group, count| {
        let mut root = vec![json!(group)];
        root.extend((0..count).map(|_| json!(["global"])));
        Value::Array(root)
    };
    let mut relays = vec![json!("relay")];
    relays.extend(
        (0..=crate::plan::MAX_RELAYS).map(|number| json!(format!("wss://r{number}.example/"))),
    );
    let mut follows = event(1000, 1, 3, vec![]);
    follows.tags.extend((2..=602).map(|i| tag("p", &key(i))));
    store.insert_deferred(follows, None);
    for (feed, error) in [
        (json!({}), "invalid"),
        (json!(["tag", "#t", "x".repeat(16_384)]), "size"),
        (deep, "depth"),
        (repeated("intersection", 64), "nodes"),
        (repeated("union", 17), "wants"),
        (json!(["scope", "follows"]), "authors"),
        (Value::Array(relays), "relays"),
    ] {
        let plan = compile(&store, &query(feed));
        assert_eq!(plan.error, Some(error));
        assert!(plan.branches.is_empty());
    }
}

#[test]
fn published_feed_round_trips_through_a_kind_31890_address()
-> Result<(), Box<dyn std::error::Error>> {
    let store = Store::new(4096);
    let expression = json!([
        "intersection",
        ["scope", "follows"],
        ["tag", "#t", "nostr"],
        ["kind", 1]
    ]);
    let tags = catalog::tags(
        &store,
        &key(1),
        "follows".into(),
        "Nostr".into(),
        expression.clone(),
    )?;
    let published = event(5, 1, catalog::KIND, tags);
    let row = catalog::row(&published, &store).ok_or("valid public feed")?;
    assert_eq!(row["title"], "Nostr");
    assert_eq!(
        serde_json::from_str::<Value>(row["json"].as_str().ok_or("feed JSON missing")?)?,
        expression
    );
    let Some(NostrEntity::Naddr(pointer)) = row["address"].as_str().and_then(decode_nip19) else {
        return Err("expected shareable naddr".into());
    };
    assert_eq!(
        (pointer.kind, pointer.pubkey, pointer.identifier),
        (catalog::KIND, key(1), "follows".into())
    );
    Ok(())
}

#[test]
fn explicit_routes_share_the_planner_budget_across_branches() {
    let store = Store::new(4096);
    let mut routes = vec![json!("relay")];
    routes.extend((0..crate::plan::MAX_RELAYS).map(|i| json!(format!("wss://r{i}.example/"))));
    routes.push(json!("wss://r0.example"));
    let feed = json!(["union", routes, ["relay", "wss://r0.example/"]]);
    assert!(feed.to_string().len() <= super::MAX_BYTES);
    let plan = compile(&store, &query(feed));
    assert_eq!(plan.error, None);
    assert_eq!(
        plan.branches[0].relays.as_ref().map(Vec::len),
        Some(crate::plan::MAX_RELAYS)
    );
    let overflow = json!(["union", routes, ["relay", "wss://extra.example/"]]);
    let plan = compile(&store, &query(overflow));
    assert_eq!(plan.error, Some("relays"));
    assert!(plan.branches.is_empty());
}
