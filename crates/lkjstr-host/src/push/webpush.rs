use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD as B64};
use hkdf::Hkdf;
use p256::{
    PublicKey, SecretKey, ecdh::EphemeralSecret, ecdsa::signature::Signer,
    elliptic_curve::sec1::ToEncodedPoint,
};
use rand_core::{OsRng, RngCore};
use ring::aead;
use serde_json::json;
use sha2::Sha256;
use std::{
    fs::{self, OpenOptions},
    io::{self, Write},
    os::unix::fs::{OpenOptionsExt, PermissionsExt},
    path::Path,
};
use url::Url;

const RECORD_SIZE: u32 = 4096;

pub(super) struct Vapid {
    private: p256::ecdsa::SigningKey,
    pub public: String,
}

impl Vapid {
    pub fn load(root: &Path) -> io::Result<Self> {
        let path = root.join("vapid.key");
        if !path.exists() {
            let key = SecretKey::random(&mut OsRng);
            let mut nonce = [0; 16];
            OsRng
                .try_fill_bytes(&mut nonce)
                .map_err(|_| io::Error::other("randomness unavailable"))?;
            let pending = root.join(format!(".vapid-{}", B64.encode(nonce)));
            let mut writer = OpenOptions::new()
                .write(true)
                .create_new(true)
                .mode(0o600)
                .open(&pending)?;
            let saved = writer
                .write_all(&key.to_bytes())
                .and_then(|()| writer.sync_all())
                .and_then(|()| fs::hard_link(&pending, &path));
            fs::remove_file(&pending)?;
            if let Err(error) = saved
                && error.kind() != io::ErrorKind::AlreadyExists
            {
                return Err(error);
            }
            fs::File::open(root)?.sync_all()?;
        }
        let metadata = fs::symlink_metadata(&path)?;
        if !metadata.is_file() || metadata.permissions().mode() & 0o777 != 0o600 {
            return Err(io::Error::other("invalid VAPID file"));
        }
        let key = SecretKey::from_slice(&fs::read(path)?)
            .map_err(|_| io::Error::other("invalid VAPID key"))?;
        let public = B64.encode(key.public_key().to_encoded_point(false).as_bytes());
        Ok(Self {
            private: key.into(),
            public,
        })
    }

    fn authorization(&self, endpoint: &Url, origin: &str, now: u64) -> String {
        let head = B64.encode(br#"{"typ":"JWT","alg":"ES256"}"#);
        let claims = B64.encode(
            json!({
                "aud": endpoint.origin().ascii_serialization(),
                "exp": now + 3600,
                "sub": origin,
            })
            .to_string(),
        );
        let data = format!("{head}.{claims}");
        let sig: p256::ecdsa::Signature = self.private.sign(data.as_bytes());
        format!(
            "vapid t={data}.{}, k={}",
            B64.encode(sig.to_bytes()),
            self.public
        )
    }

    pub async fn send(
        &self,
        client: &reqwest::Client,
        endpoint: Url,
        origin: &str,
        keys: &Keys,
        payload: &[u8],
    ) -> Result<reqwest::StatusCode, ()> {
        let body = keys.encrypt(payload)?;
        let authorization = self.authorization(&endpoint, origin, super::now());
        Ok(client
            .post(endpoint)
            .header("Authorization", authorization)
            .header("TTL", "300")
            .header("Urgency", "high")
            .header("Content-Encoding", "aes128gcm")
            .header("Content-Type", "application/octet-stream")
            .body(body)
            .send()
            .await
            .map_err(|_| ())?
            .status())
    }
}

pub(super) struct Keys {
    receiver: PublicKey,
    auth: [u8; 16],
}

impl Keys {
    pub fn parse(public: &str, auth: &str) -> Option<Self> {
        let public = B64.decode(public).ok()?;
        if public.len() != 65 || public.first() != Some(&4) {
            return None;
        }
        Some(Self {
            receiver: PublicKey::from_sec1_bytes(&public).ok()?,
            auth: B64.decode(auth).ok()?.try_into().ok()?,
        })
    }

    fn encrypt(&self, payload: &[u8]) -> Result<Vec<u8>, ()> {
        let ephemeral = EphemeralSecret::random(&mut OsRng);
        let sender = ephemeral.public_key().to_encoded_point(false);
        let receiver = self.receiver.to_encoded_point(false);
        let shared = ephemeral.diffie_hellman(&self.receiver);
        let mut salt = [0; 16];
        OsRng.try_fill_bytes(&mut salt).map_err(|_| ())?;
        seal(
            Encryption {
                auth: &self.auth,
                shared: shared.raw_secret_bytes().as_ref(),
                salt,
                sender: sender.as_bytes(),
                receiver: receiver.as_bytes(),
            },
            payload,
        )
    }
}

struct Encryption<'a> {
    auth: &'a [u8],
    shared: &'a [u8],
    salt: [u8; 16],
    sender: &'a [u8],
    receiver: &'a [u8],
}

fn seal(input: Encryption<'_>, payload: &[u8]) -> Result<Vec<u8>, ()> {
    // RFC 8291 uses one final record (2 delimiter), with the RFC 8188 header.
    if payload.len() > 3993 {
        return Err(());
    }
    let mut info = b"WebPush: info\0".to_vec();
    info.extend_from_slice(input.receiver);
    info.extend_from_slice(input.sender);
    let mut ikm = [0; 32];
    Hkdf::<Sha256>::new(Some(input.auth), input.shared)
        .expand(&info, &mut ikm)
        .map_err(|_| ())?;
    let extract = Hkdf::<Sha256>::new(Some(&input.salt), &ikm);
    let mut cek = [0; 16];
    let mut nonce = [0; 12];
    extract
        .expand(b"Content-Encoding: aes128gcm\0", &mut cek)
        .map_err(|_| ())?;
    extract
        .expand(b"Content-Encoding: nonce\0", &mut nonce)
        .map_err(|_| ())?;
    let key = aead::UnboundKey::new(&aead::AES_128_GCM, &cek).map_err(|_| ())?;
    let mut record = payload.to_vec();
    record.push(2);
    aead::LessSafeKey::new(key)
        .seal_in_place_append_tag(
            aead::Nonce::assume_unique_for_key(nonce),
            aead::Aad::empty(),
            &mut record,
        )
        .map_err(|_| ())?;
    let mut wire = input.salt.to_vec();
    wire.extend_from_slice(&RECORD_SIZE.to_be_bytes());
    wire.push(65);
    wire.extend_from_slice(input.sender);
    wire.extend(record);
    Ok(wire)
}

#[cfg(test)]
#[path = "webpush_test.rs"]
mod tests;
