//! Test-signer crypto for loopback conformance. Secret scalars never leave the helper.
pub fn crypt(
    bytes: &[u8; 32],
    operation: &str,
    peer: &str,
    data: &str,
) -> Result<String, Box<dyn std::error::Error>> {
    let key = lava89_nips::keys::SecretKey::from_bytes(*bytes)?;
    let peer = lava89_nips::unhex::<32>(peer)?;
    if operation == "nip04.decrypt" || operation == "nip04_decrypt" {
        return Ok(lava89_nips::nip04::decrypt(data, &key, &peer)?);
    }
    let conversation = lava89_nips::nip44::conversation_key(&key, &peer)?;
    match operation {
        "nip44.encrypt" | "nip44_encrypt" => Ok(lava89_nips::nip44::encrypt(
            data,
            &conversation,
            lava89_protocol::generate_secret_key().as_bytes(),
        )?),
        "nip44.decrypt" | "nip44_decrypt" => Ok(lava89_nips::nip44::decrypt(data, &conversation)?),
        _ => Err("unsupported fixture crypto".into()),
    }
}
