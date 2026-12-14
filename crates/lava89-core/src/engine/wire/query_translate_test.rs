use super::resolve_reference;
use crate::engine::protocol::Source;
use lava89_protocol::{AddressPointer, Nip19Error, encode_naddr};

#[test]
fn custom_address_hints_are_admitted_for_manifest_reads() -> Result<(), Nip19Error> {
    let relay = "wss://manifest.test/";
    let pointer = |kind| {
        encode_naddr(&AddressPointer {
            pubkey: "79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798".into(),
            identifier: "lamp".into(),
            kind,
            relays: Some(vec![relay.into()]),
        })
    };
    let manifest = pointer(35129)?;
    let article = pointer(30023)?;
    let hints = |reference, manifests| {
        resolve_reference(reference, Source::Custom, manifests).map(|(_, relays)| relays)
    };
    assert_eq!(hints(&manifest, true), Some(vec![relay.into()]));
    assert_eq!(hints(&manifest, false), Some(vec![]));
    assert_eq!(hints(&article, true), Some(vec![]));
    Ok(())
}
