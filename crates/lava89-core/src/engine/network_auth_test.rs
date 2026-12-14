use super::*;

#[test]
fn repeated_challenges_share_the_connection_history() {
    let url = "wss://auth.test/";
    let mut network = Network::default();
    network.relays.insert(
        url.into(),
        Relay {
            online: true,
            ..Default::default()
        },
    );
    network.auth_challenge(url, "first".into());
    network.auth_challenge(url, "first".into());
    network.auth_challenge(url, "new".into());
    network.auth_challenge(url, "first".into());
    assert_eq!(network.relays[url].auth.challenge.as_deref(), Some("new"));
    assert_eq!(network.relays[url].auth.seen.len(), 2);
    if let Some(relay) = network.relays.get_mut(url) {
        relay.auth.reset();
    }
    network.auth_challenge(url, "first".into());
    assert_eq!(network.relays[url].auth.challenge.as_deref(), Some("first"));
}
