use super::*;

fn reach(relays: [Relay; 2]) -> (usize, usize) {
    let mut n = Network::default();
    for (i, relay) in relays.into_iter().enumerate() {
        n.relays.insert(format!("wss://{i}.test"), relay);
    }
    n.reach()
}

#[test]
fn a_relay_nothing_has_tried_is_not_an_outage() {
    let idle = Relay::default;
    let connecting = || Relay {
        connecting: true,
        ..idle()
    };
    let failed = || Relay {
        failures: 1,
        ..idle()
    };
    let online = || Relay {
        online: true,
        ..idle()
    };
    assert_eq!(reach([idle(), idle()]), (0, 0));
    assert_eq!(reach([connecting(), idle()]), (0, 1));
    assert_eq!(reach([failed(), connecting()]), (0, 2));
    assert_eq!(reach([failed(), online()]), (1, 2));
}
