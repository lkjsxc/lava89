//! LNURL-pay without Nostr authorization: exact metadata and amount commitments.
use lava89_nips::lnurl;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use url::Url;

const MAX_MSAT: u64 = (1 << 40) * 1000;
type Result<T> = std::result::Result<T, &'static str>;

fn endpoint(raw: &str) -> Result<Url> {
    crate::engine::zaps::url::https(raw).map_err(|_| "address-not-found")
}

pub fn target(raw: &str) -> Result<Url> {
    let raw = raw.trim();
    let raw = if raw
        .get(..10)
        .is_some_and(|p| p.eq_ignore_ascii_case("lightning:"))
    {
        &raw[10..]
    } else {
        raw
    };
    if raw
        .get(..6)
        .is_some_and(|p| p.eq_ignore_ascii_case("lnurl1"))
    {
        return endpoint(&lnurl::decode(raw).map_err(|_| "address-not-found")?);
    }
    let (name, domain) = raw.split_once('@').ok_or("address-not-found")?;
    if matches!(name, "." | "..")
        || raw.len() > 320
        || name.is_empty()
        || name.len() > 128
        || !name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_.+".contains(&b))
        || domain.is_empty()
        || domain
            .chars()
            .any(|c| c.is_whitespace() || "/?#:@\\%".contains(c))
    {
        return Err("address-not-found");
    }
    let mut url = endpoint(&format!("https://{domain}/"))?;
    url.set_path(&format!("/.well-known/lnurlp/{name}"));
    Ok(url)
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Address {
    pub input: String,
    pub domain: String,
    pub callback: String,
    pub metadata: String,
    pub description: String,
    pub min_msat: u64,
    pub max_msat: u64,
    pub comment_allowed: usize,
    pub expires_at: u64,
}
pub fn provider(input: &str, url: &Url, v: &Value, now: u64) -> Result<Address> {
    let invalid = "address-not-found";
    if v["status"] == "ERROR" || v["tag"] != "payRequest" {
        return Err(invalid);
    }
    let callback = endpoint(v["callback"].as_str().ok_or(invalid)?)?;
    if callback
        .query_pairs()
        .any(|(k, _)| matches!(k.as_ref(), "amount" | "comment" | "nostr" | "lnurl"))
    {
        return Err(invalid);
    }
    let min = v["minSendable"].as_u64().ok_or(invalid)?;
    let max = v["maxSendable"].as_u64().ok_or(invalid)?.min(MAX_MSAT);
    if min == 0 || min > max || min.div_ceil(1000) > max / 1000 {
        return Err(invalid);
    }
    let comment_allowed = match v.get("commentAllowed") {
        Some(n) => n.as_u64().ok_or(invalid)?.min(4096) as usize,
        None => 0,
    };
    if let Some(payer) = v.get("payerData")
        && payer
            .as_object()
            .is_none_or(|fields| fields.values().any(|v| v["mandatory"] != false))
    {
        return Err(invalid);
    }
    let metadata = v["metadata"]
        .as_str()
        .filter(|s| s.len() <= 64 * 1024)
        .ok_or(invalid)?;
    let entries: Vec<[String; 2]> = serde_json::from_str(metadata).map_err(|_| invalid)?;
    if entries.len() > 32 {
        return Err(invalid);
    }
    let mut plain = entries.iter().filter(|p| p[0] == "text/plain");
    let description = plain.next().filter(|p| p[1].len() <= 4096).ok_or(invalid)?[1].clone();
    if plain.next().is_some() {
        return Err(invalid);
    }
    Ok(Address {
        input: input.into(),
        domain: url.host_str().ok_or(invalid)?.into(),
        callback: callback.into(),
        metadata: metadata.into(),
        description,
        min_msat: min,
        max_msat: max,
        comment_allowed,
        expires_at: now.saturating_add(600_000),
    })
}
impl Address {
    pub fn request(&self, amount: u64, comment: &str, now: u64) -> Result<Url> {
        let msat = amount.checked_mul(1000).ok_or("address-range")?;
        if msat < self.min_msat || msat > self.max_msat || amount == 0 {
            return Err("address-range");
        }
        if comment.encode_utf16().count() > self.comment_allowed {
            return Err("address-range");
        }
        if now >= self.expires_at {
            return Err("address-unanswered");
        }
        let mut url = endpoint(&self.callback)?;
        url.query_pairs_mut()
            .append_pair("amount", &msat.to_string());
        if !comment.is_empty() {
            url.query_pairs_mut().append_pair("comment", comment);
        }
        Ok(url)
    }
    pub fn invoice(&self, value: &Value, amount: u64) -> Result<String> {
        let pr = value["pr"]
            .as_str()
            .filter(|s| s.len() <= 8192)
            .ok_or("address-mismatch")?;
        if value["status"] == "ERROR" {
            return Err("address-mismatch");
        }
        let msat = amount.checked_mul(1000).ok_or("address-mismatch")?;
        lnurl::invoice(pr, self.metadata.as_bytes(), msat).map_err(|_| "address-mismatch")?;
        Ok(pr.into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn addresses_and_lnurls() -> Result<()> {
        let url = target("LIGHTNING:Alice+1@Example.com")?;
        assert_eq!(
            url.as_str(),
            "https://example.com/.well-known/lnurlp/Alice+1"
        );
        let encoded = lnurl::encode(url.as_str()).map_err(|_| "encode")?;
        assert_eq!(target(&encoded.to_uppercase())?, url);
        for bad in [
            "a@localhost",
            "a@127.0.0.1",
            "a@host.example/path",
            "a@x@y.example",
            "@example.com",
            "lnurl1invalid",
        ] {
            assert!(target(bad).is_err(), "{bad}");
        }
        Ok(())
    }
    #[test]
    fn limits_and_comment() -> Result<()> {
        let url = target("a@example.com")?;
        let a = provider(
            "a@example.com",
            &url,
            &json!({
                "tag":"payRequest","callback":"https://example.com/cb?token=x",
                "minSendable":1001,"maxSendable":3999,"commentAllowed":2,
                "metadata":"[[\"text/plain\",\"Fixture\"]]"
            }),
            1,
        )?;
        assert!(a.request(1, "", 2).is_err());
        assert!(a.request(4, "", 2).is_err());
        assert!(a.request(2, "abc", 2).is_err());
        assert!(a.request(2, "😀a", 2).is_err());
        assert_eq!(
            a.request(3, "&?", 2)?.as_str(),
            "https://example.com/cb?token=x&amount=3000&comment=%26%3F"
        );
        assert!(a.request(2, "", 600001).is_err());
        assert_eq!(
            a.invoice(&json!({"pr":"not an invoice"}), 2),
            Err("address-mismatch")
        );
        Ok(())
    }
}
