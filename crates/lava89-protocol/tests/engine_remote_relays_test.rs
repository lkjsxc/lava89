//! A bunker address may name more relays than one RPC opens sockets for.
#![allow(clippy::expect_used)]
use lava89_protocol::remote::Remote;

#[test]
fn bunker_address_with_four_relays_signs_in_over_the_first_three() {
    let peer = "ab".repeat(32);
    let (remote, token) = Remote::parse(&format!(
        "bunker://{peer}?relay=wss://a.test&relay=wss://b.test&relay=wss://b.test/\
         &relay=wss://c.test&relay=wss://d.test&secret=made-up&name=%E7%BD%B2%E5%90%8D"
    ))
    .expect("a valid bunker address");
    assert_eq!(remote.peer, peer);
    assert_eq!(
        remote.relays,
        ["wss://a.test/", "wss://b.test/", "wss://c.test/"]
    );
    assert_eq!(token.as_deref(), Some("made-up"));
    assert!(Remote::parse(&format!("bunker://{peer}?secret=made-up")).is_none());
}
