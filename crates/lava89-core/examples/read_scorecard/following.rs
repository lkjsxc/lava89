//! Independent signed Following witness using the existing scorecard transport.
use super::{
    fixture::{AUTHORS, Failure, Fixture, RELAYS, START},
    following_fixture::{HEAD, fixture},
    metrics::Metrics,
    transport::Transport,
};
use lava89_core::engine::{
    Engine,
    clients::Clients,
    protocol::{Input, Output},
};
use serde_json::{Value, json};
use std::collections::BTreeMap;

const OLDER: &str = "following-older";
const DURATION: u64 = 12_000;

fn send(engine: &mut Engine, clients: &mut Clients, client: u64, input: Input, now: u64) {
    for input in clients.input(client, input, now) {
        engine.input(input, now);
    }
}

fn run(fixture: &Fixture, warm: bool) -> Result<Value, Failure> {
    let mut engine = Engine::new();
    engine.store = fixture.store();
    if warm {
        // A sparse verified warm checkpoint has a new head and holes inside and
        // below it. Network repair must still find the independent missing IDs.
        for (n, event) in fixture
            .events
            .iter()
            .enumerate()
            .filter(|(n, _)| n % 13 == 0)
        {
            let relay = fixture
                .relays
                .iter()
                .find(|relay| !relay.refuses && relay.events.contains(&n));
            engine
                .store
                .insert(event.clone(), relay.map(|relay| relay.url.as_str()));
        }
    }
    let mut clients = Clients::default();
    let first = clients.connect(START).ok_or("first scorecard client")?;
    let second = clients.connect(START).ok_or("second scorecard client")?;
    let query = &fixture.queries[0].1;
    engine.input(
        Input::Configure {
            relays: fixture.relays.iter().map(|r| r.url.clone()).collect(),
        },
        START,
    );
    for (client, sub) in [(first, HEAD), (second, OLDER)] {
        send(
            &mut engine,
            &mut clients,
            client,
            Input::Open {
                sub: sub.into(),
                query: query.clone(),
            },
            START,
        );
    }
    let head = format!("{first}:{HEAD}");
    let older = format!("{second}:{OLDER}");
    let mut output_rows = BTreeMap::new();
    let mut transport = Transport::default();
    let mut metrics = Metrics::default();
    metrics.following = Some(Vec::new());
    let mut first_window_ms = None;
    let mut full_store_ms = None;
    let mut before_close = Value::Null;
    let mut after_close = Value::Null;
    for elapsed in (0..=DURATION).step_by(10) {
        let now = START + elapsed;
        if elapsed == 1_000 {
            send(
                &mut engine,
                &mut clients,
                second,
                Input::Window {
                    sub: OLDER.into(),
                    anchor: None,
                    before: 0,
                    after: 800,
                },
                now,
            );
        }
        if elapsed == DURATION - 1_000 {
            before_close = json!(engine.network.open_wires());
            send(
                &mut engine,
                &mut clients,
                first,
                Input::Close { sub: HEAD.into() },
                now,
            );
        }
        if elapsed == DURATION - 500 {
            after_close = json!(engine.network.open_wires());
        }
        transport.deliver(&mut engine, fixture, &mut metrics, now)?;
        engine.tick(now);
        transport.effects(&mut engine, fixture, &mut metrics, now)?;
        metrics.observe(&engine, fixture, now);
        for output in engine.drain() {
            let (sub, ids) = match output {
                Output::Rows { sub, items, .. } => (sub, items.into_iter().map(|r| r.id).collect()),
                Output::Patch { sub, order, .. } => (sub, order),
                _ => continue,
            };
            if sub == head && fixture.screens[HEAD].iter().all(|id| ids.contains(id)) {
                first_window_ms.get_or_insert(elapsed);
            }
            output_rows.insert(sub, ids);
        }
        if full_store_ms.is_none()
            && fixture
                .wanted
                .iter()
                .all(|id| engine.store.lease(id).is_some())
        {
            full_store_ms = Some(elapsed);
        }
    }
    let mut expected: Vec<_> = fixture.events.iter().collect();
    expected.sort_by(|a, b| (b.created_at, &b.id).cmp(&(a.created_at, &a.id)));
    let expected: Vec<_> = expected.into_iter().map(|e| e.id.clone()).collect();
    let actual = output_rows.remove(&older).unwrap_or_default();
    let missing: Vec<_> = fixture
        .wanted
        .iter()
        .filter(|id| engine.store.lease(id).is_none())
        .collect();
    let mut result = metrics.finish(&engine, fixture);
    result["missingStoreIds"] = json!(missing);
    result["reader"] = json!({"warm":warm,"observedRows":actual.len(),
        "orderedExact":actual == expected, "firstWindowMs":first_window_ms, "fullStoreMs":full_store_ms,
        "beforeFirstClientClose":before_close,"afterFirstClientClose":after_close});
    result["followingReqFrames"] = json!(metrics.following);
    send(
        &mut engine,
        &mut clients,
        second,
        Input::Close { sub: OLDER.into() },
        START + DURATION + 1,
    );
    transport.effects(&mut engine, fixture, &mut metrics, START + DURATION + 1)?;
    result["activeSubscriptionsAfterClose"] =
        json!(engine.network.open_wires().values().sum::<usize>());
    Ok(result)
}

pub(super) fn report() -> Result<Value, Failure> {
    let fixture = fixture()?;
    Ok(json!({
        "fixtureFingerprint":fixture.fingerprint, "authors":AUTHORS, "relayCandidates":RELAYS,
        "events":fixture.events.len(), "simulationMs":DURATION, "authorShards":cfg!(feature = "following-shards"),
        "runs":[run(&fixture, false)?, run(&fixture, true)?]
    }))
}
