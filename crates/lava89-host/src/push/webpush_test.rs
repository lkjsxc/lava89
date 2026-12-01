use super::*;
use ring::hkdf;

// RFC 8291 section 5 and appendix A. The receiver uses ring HKDF, independent
// from the sender's derivation, and checks the published exact ciphertext.
#[test]
fn rfc_8291_ciphertext_and_independent_receiver() -> Result<(), String> {
    let b64 = |raw| B64.decode(raw).map_err(|_| "invalid vector".to_string());
    let sender = b64(concat!(
        "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIg",
        "Dll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8"
    ))?;
    let receiver = b64(concat!(
        "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcx",
        "aOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4"
    ))?;
    let auth = b64("BTBZMqHH6r4Tts7J_aSIgg")?;
    let salt = b64("DGv6ra1nlYgDCS1FRnbzlw")?
        .try_into()
        .map_err(|_| "salt")?;
    let shared = b64("kyrL1jIIOHEzg3sM2ZWRHDRB62YACZhhSlknJ672kSs")?;
    let plaintext = b64("V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24")?;
    let wire = seal(
        Encryption {
            auth: &auth,
            shared: &shared,
            salt,
            sender: &sender,
            receiver: &receiver,
        },
        &plaintext,
    )
    .map_err(|()| "seal")?;
    assert_eq!(
        B64.encode(&wire),
        concat!(
            "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml",
            "mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT",
            "pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
        )
    );

    let private = SecretKey::from_slice(&b64("q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94")?)
        .map_err(|_| "receiver key")?;
    let public = PublicKey::from_sec1_bytes(&wire[21..86]).map_err(|_| "sender key")?;
    let secret = p256::ecdh::diffie_hellman(private.to_nonzero_scalar(), public.as_affine());
    let mix = [b"WebPush: info\0".as_slice(), &receiver, &wire[21..86]].concat();
    let prk = hkdf::Salt::new(hkdf::HKDF_SHA256, &auth).extract(secret.raw_secret_bytes().as_ref());
    let ikm = expand::<32>(&prk, &mix)?;
    let content = hkdf::Salt::new(hkdf::HKDF_SHA256, &wire[..16]).extract(&ikm);
    let cek = expand::<16>(&content, b"Content-Encoding: aes128gcm\0")?;
    let nonce = expand::<12>(&content, b"Content-Encoding: nonce\0")?;
    let key = aead::UnboundKey::new(&aead::AES_128_GCM, &cek).map_err(|_| "open key")?;
    let mut record = wire[86..].to_vec();
    let plain = aead::LessSafeKey::new(key)
        .open_in_place(
            aead::Nonce::assume_unique_for_key(nonce),
            aead::Aad::empty(),
            &mut record,
        )
        .map_err(|_| "decrypt")?;
    assert_eq!(plain.split_last(), Some((&2, plaintext.as_slice())));
    Ok(())
}

struct Len(usize);
impl hkdf::KeyType for Len {
    fn len(&self) -> usize {
        self.0
    }
}

fn expand<const N: usize>(prk: &hkdf::Prk, label: &[u8]) -> Result<[u8; N], String> {
    let mut out = [0; N];
    prk.expand(&[label], Len(N))
        .and_then(|okm| okm.fill(&mut out))
        .map_err(|_| "expand".to_string())?;
    Ok(out)
}
