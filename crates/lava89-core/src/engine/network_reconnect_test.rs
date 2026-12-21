use super::*;
use crate::store::Store;

const NOW: u64 = 100_000;

fn routes() -> Vec<String> {
    (0..8).map(|i| format!("wss://r{i}.test/")).collect()
}

#[test]
fn equal_ingress_retries_span_the_existing_backoff_window() {
    let mut net = Network::default();
    net.configure(routes(), NOW);
    net.library_idle_until = NOW + 10_000;
    for url in routes() {
        net.relay_opened(&url, NOW);
        net.disconnected(&url, NOW + 100);
    }
    net.drain_effects();
    for elapsed in (0..=3000).step_by(250) {
        net.tick(NOW + 100 + elapsed);
        let attempts = net
            .drain_effects()
            .into_iter()
            .filter(|e| matches!(e, Effect::Connect(_)))
            .count();
        assert!(attempts <= 3);
        if elapsed < 2000 {
            assert_eq!(attempts, 0);
        }
    }
    assert_eq!(net.relays.values().filter(|r| r.connecting).count(), 8);
}

#[test]
fn simultaneous_wake_spreads_only_answered_background_replays() {
    let mut net = Network::default();
    let urls = routes();
    net.configure(urls.clone(), NOW);
    let wants = urls
        .iter()
        .map(|url| {
            (
                "~account-discovery".into(),
                NostrFilter {
                    authors: Some(vec!["a".repeat(64)]),
                    kinds: Some(vec![3]),
                    limit: Some(1),
                    ..Default::default()
                },
                Query {
                    source: Source::Relay,
                    target: Some(url.clone()),
                    ..Default::default()
                },
            )
        })
        .collect();
    net.plan(wants, &Store::new(100), NOW);
    for url in &urls {
        net.relay_opened(url, NOW);
    }
    net.tick(NOW + 500);
    assert_eq!(net.requests.values().filter(|r| r.sent).count(), 8);
    for r in net.requests.values_mut() {
        if r.relay != urls[1] {
            r.answered(NOW + 600, false);
        }
    }
    for url in &urls {
        net.disconnected(url, NOW + 700);
    }
    net.wake_relays(NOW + 800);
    net.tick(NOW + 800);
    for url in &urls {
        net.relay_opened(url, NOW + 900);
    }
    net.tick(NOW + 900);
    let sent = |net: &Network| net.requests.values().filter(|r| r.sent).count();
    assert!(sent(&net) <= 2);
    let sent_on =
        |net: &Network, i: usize| net.requests.values().any(|r| r.relay == urls[i] && r.sent);
    assert!(sent_on(&net, 1), "the interrupted first page is urgent");
    // A new owner or a verification gap supersedes an outstanding replay delay.
    assert!(!sent_on(&net, 3) && !sent_on(&net, 4));
    for r in net.requests.values_mut() {
        if r.relay == urls[3] {
            r.members.insert("~list-action:edit".into());
        }
        if r.relay == urls[4] {
            r.verification_retry = true;
        }
    }
    net.tick(NOW + 901);
    assert!(sent_on(&net, 3) && sent_on(&net, 4));
    net.tick(NOW + 1_900);
    assert_eq!(sent(&net), 8);
}
