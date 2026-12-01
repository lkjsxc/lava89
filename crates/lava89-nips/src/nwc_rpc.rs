use super::*;
use crate::{nip04, nip44};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use zeroize::Zeroizing;

impl Connection {
    /// Sign one encrypted command with a sharp expiration and fresh caller-supplied entropy.
    pub fn request(
        &self,
        method: &Method,
        scheme: Scheme,
        at: u64,
        expires: u64,
        nonce: &[u8; 32],
        auxiliary: &[u8; 32],
    ) -> Result<Event> {
        let params = match method {
            Method::Pay { invoice, .. } if invoice.len() <= 8192 => json!({"invoice":invoice}),
            Method::Pay { .. } => return Err(Error::Size),
            _ => json!({}),
        };
        let text = Zeroizing::new(json!({"method":method.code(),"params":params}).to_string());
        let peer = unhex(&self.peer)?;
        let ciphertext = match scheme {
            Scheme::Nip44V2 => {
                nip44::encrypt(&text, &nip44::conversation_key(&self.secret, &peer)?, nonce)?
            }
            Scheme::Nip04 => nip04::encrypt_nwc(&text, &self.secret, &peer, &nonce[..16])?,
        };
        UnsignedEvent::new(
            self.client(),
            at,
            REQUEST,
            vec![
                vec!["p".into(), self.peer.clone()],
                vec!["expiration".into(), expires.to_string()],
                vec!["encryption".into(), scheme.code().into()],
            ],
            ciphertext,
        )
        .sign(&self.secret, auxiliary)
    }

    /// Match the signed wallet, client, request, deadline and response method before using the reply.
    pub fn response(
        &self,
        event: &Event,
        request: &Event,
        method: &Method,
        scheme: Scheme,
        now: u64,
    ) -> Result<Reply> {
        if event.data.pubkey != self.peer
            || event.data.kind != RESPONSE
            || event.data.created_at.saturating_add(60) < request.data.created_at
            || event.data.created_at > now.saturating_add(60)
            || unique(&event.data.tags, "e")? != Some(request.id.as_str())
            || unique(&event.data.tags, "p")? != Some(request.data.pubkey.as_str())
            || unique(&event.data.tags, "encryption")?.is_some_and(|value| value != scheme.code())
        {
            return Err(Error::Identity);
        }
        event.verify()?;
        let peer = unhex(&self.peer)?;
        let plaintext = Zeroizing::new(match scheme {
            Scheme::Nip44V2 => nip44::decrypt(
                &event.data.content,
                &nip44::conversation_key(&self.secret, &peer)?,
            )?,
            Scheme::Nip04 => nip04::decrypt(&event.data.content, &self.secret, &peer)?,
        });
        let response: Response = serde_json::from_str(&plaintext)?;
        if response.result_type != method.code() {
            return Err(Error::Invalid);
        }
        if response.error.as_object().is_some() && response.result.is_null() {
            return Ok(Reply::Refused);
        }
        if !response.error.is_null() {
            return Err(Error::Invalid);
        }
        match method {
            Method::Info => Ok(Reply::Name(
                response
                    .result
                    .as_object()
                    .ok_or(Error::Invalid)?
                    .get("alias")
                    .and_then(Value::as_str)
                    .and_then(|alias| self.public_name(alias)),
            )),
            Method::Balance => response.result["balance"]
                .as_u64()
                .filter(|v| *v < (1u64 << 53))
                .map(Reply::Balance)
                .ok_or(Error::Invalid),
            Method::Pay { hash, .. } => {
                let preimage = Zeroizing::new(unhex::<32>(
                    response.result["preimage"].as_str().ok_or(Error::Invalid)?,
                )?);
                let observed: [u8; 32] = Sha256::digest(preimage.as_slice()).into();
                if observed == *hash {
                    Ok(Reply::Paid)
                } else {
                    Err(Error::Authentication)
                }
            }
        }
    }
}

#[derive(Deserialize)]
struct Response {
    result_type: String,
    #[serde(default)]
    error: Value,
    #[serde(default)]
    result: Value,
}
