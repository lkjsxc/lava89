use lava89_core::engine::network::{Effect, Network};

#[test]
fn repeated_readmission_does_not_refetch_nip11() {
    let mut network = Network::default();
    let a = "wss://one.test/";
    let b = "wss://two.test/";
    network.configure(vec![a.into()], 100);
    assert!(
        network
            .drain_effects()
            .iter()
            .any(|effect| matches!(effect, Effect::Inspect(url) if url == a))
    );
    // The malformed document is a completed negative result.
    network.relay_information(a, "not JSON");
    for now in 1..20 {
        network.configure(vec![b.into()], now * 1_000);
        network.drain_effects();
        network.configure(vec![a.into()], now * 1_000 + 100);
        assert!(
            network
                .drain_effects()
                .iter()
                .all(|effect| !matches!(effect, Effect::Inspect(url) if url == a)),
            "a failed inspection must rest across route re-admission"
        );
    }
}
