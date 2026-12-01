#![allow(clippy::unwrap_used)]
use lkjstr_nips::{
    event::{Event, UnsignedEvent},
    keys::SecretKey,
    nip44,
    nwc::{self, Connection, Method, Reply, Scheme},
};
use serde_json::json;
use sha2::{Digest, Sha256};

fn event(signer: &SecretKey, kind: u16, tags: Vec<Vec<String>>, content: String) -> Event {
    UnsignedEvent::new(signer.public_key(), 100, kind, tags, content)
        .sign(signer, &[8; 32])
        .unwrap()
}
fn fixture() -> (SecretKey, SecretKey, Connection) {
    let wallet = SecretKey::from_bytes([2; 32]).unwrap();
    let client = SecretKey::from_bytes([3; 32]).unwrap();
    let uri = format!(
        "nostr+walletconnect://{}?relay=wss%3A%2F%2Fwallet.test&secret={}",
        wallet.public_key(),
        lkjstr_nips::hex(client.as_bytes())
    );
    let connection = Connection::parse(&uri).unwrap();
    (wallet, client, connection)
}

#[test]
fn negotiates_the_verified_service_and_rejects_ambiguous_connections() {
    let (wallet, client, connection) = fixture();
    let capabilities = |tags| {
        connection
            .capabilities(
                &event(&wallet, nwc::INFO, tags, "pay_invoice get_balance".into()),
                100,
            )
            .unwrap()
    };
    assert_eq!(capabilities(vec![]).scheme, Scheme::Nip04);
    let supported = capabilities(vec![vec!["encryption".into(), "nip04 nip44_v2".into()]]);
    assert_eq!(supported.scheme, Scheme::Nip44V2);
    assert!(supported.balance);
    assert!(!supported.info);
    let wrong = event(&client, nwc::INFO, vec![], "pay_invoice".into());
    assert!(connection.capabilities(&wrong, 100).is_err());
    let invalid = format!(
        "nostr+walletconnect://{}?relay=ws%3A%2F%2Fwallet.test&secret={}",
        wallet.public_key(),
        lkjstr_nips::hex(client.as_bytes()),
    );
    assert!(Connection::parse(&invalid).is_err());
}

#[test]
fn a_wallet_cannot_confirm_a_different_request_or_preimage() {
    let (wallet, client, connection) = fixture();
    let preimage = [7; 32];
    let method = Method::Pay {
        invoice: "fixture".into(),
        hash: Sha256::digest(preimage).into(),
    };
    let scheme = Scheme::Nip44V2;
    let request = connection
        .request(&method, scheme, 100, 120, &[5; 32], &[6; 32])
        .unwrap();
    request.verify().unwrap();
    let conversation = nip44::conversation_key(&wallet, &client.public_bytes()).unwrap();
    let command = nip44::decrypt(&request.data.content, &conversation).unwrap();
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&command).unwrap(),
        json!({"method":"pay_invoice","params":{"invoice":"fixture"}})
    );
    let response = |request: &str, preimage: &[u8]| {
        event(&wallet, nwc::RESPONSE, vec![
        vec!["p".into(), client.public_key()], vec!["e".into(), request.into()]
    ], nip44::encrypt(
        &json!({"result_type":"pay_invoice","error":null,"result":{"preimage":lkjstr_nips::hex(preimage)}}).to_string(),
        &conversation, &[1; 32],
    ).unwrap())
    };
    assert!(
        connection
            .response(
                &response(&request.id, &[8; 32]),
                &request,
                &method,
                scheme,
                100
            )
            .is_err()
    );
    assert!(
        connection
            .response(
                &response(&"f".repeat(64), &preimage),
                &request,
                &method,
                scheme,
                100
            )
            .is_err()
    );
    assert!(matches!(
        connection.response(
            &response(&request.id, &preimage),
            &request,
            &method,
            scheme,
            100
        ),
        Ok(Reply::Paid)
    ));
}

#[test]
fn wallet_name_sanitization_cannot_reconstruct_a_secret() {
    let (wallet, client, connection) = fixture();
    let scheme = Scheme::Nip44V2;
    let request = connection
        .request(&Method::Info, scheme, 100, 120, &[5; 32], &[6; 32])
        .unwrap();
    let key = nip44::conversation_key(&wallet, &client.public_bytes()).unwrap();
    let secret = lkjstr_nips::hex(client.as_bytes());
    let disguised = format!("{}\n{}", &secret[..32], &secret[32..]);
    for (alias, expected) in [
        ("Fixture wallet", Some("Fixture wallet")),
        (&disguised, None),
    ] {
        let reply = json!({"result_type":"get_info","error":null,"result":{"alias":alias}});
        let reply = event(
            &wallet,
            nwc::RESPONSE,
            vec![
                vec!["p".into(), client.public_key()],
                vec!["e".into(), request.id.clone()],
            ],
            nip44::encrypt(&reply.to_string(), &key, &[1; 32]).unwrap(),
        );
        assert!(matches!(
            connection.response(&reply, &request, &Method::Info, scheme, 100),
            Ok(Reply::Name(value)) if value.as_deref() == expected
        ));
    }
}
