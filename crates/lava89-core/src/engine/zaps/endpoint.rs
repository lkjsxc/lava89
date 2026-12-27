//! A recipient's verified current profile binds automatic discovery to its endpoint.
use super::{Failure, Result, url::https};
use crate::store::Store;
use lava89_nips::lnurl;
use serde_json::Value;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Binding {
    pub recipient: String,
    pub profile: String,
    pub endpoint: String,
    pub lnurl: String,
    pub address: Option<String>,
}
pub fn binding(store: &Store, recipient: &str) -> Result<Binding> {
    lnurl::public_key(recipient).map_err(|_| Failure::Rejected)?;
    let profile = store.replaceable(recipient, 0).ok_or(Failure::NotFound)?;
    let parsed = super::event(&profile)?;
    parsed.verify().map_err(|_| Failure::Rejected)?;
    let value: Value = serde_json::from_str(&profile.content).map_err(|_| Failure::Rejected)?;
    let object = value.as_object().ok_or(Failure::Rejected)?;
    let text = |field| -> Result<Option<&str>> {
        match object.get(field) {
            None | Some(Value::Null) => Ok(None),
            Some(Value::String(s)) if s.is_empty() => Ok(None),
            Some(Value::String(s)) => Ok(Some(s)),
            _ => Err(Failure::Rejected),
        }
    };
    let (endpoint, address) = if let Some(address) = text("lud16")? {
        let (url, canonical) = address_endpoint(address)?;
        (url, Some(canonical))
    } else if let Some(encoded) = text("lud06")? {
        (
            https(&lnurl::decode(encoded).map_err(|_| Failure::Rejected)?)?,
            None,
        )
    } else {
        return Err(Failure::NoAddress);
    };
    let endpoint = endpoint.to_string();
    let encoded = lnurl::encode(&endpoint).map_err(|_| Failure::Rejected)?;
    Ok(Binding {
        recipient: recipient.to_owned(),
        profile: profile.id.clone(),
        endpoint,
        lnurl: encoded,
        address,
    })
}
/// The endpoint and the canonical form of a Lightning address. Names are lowercase (LUD-16); people type capitals.
pub(crate) fn address_endpoint(address: &str) -> Result<(url::Url, String)> {
    if address.len() > 320 {
        return Err(Failure::TooLarge);
    }
    let (name, domain) = address.rsplit_once('@').ok_or(Failure::Rejected)?;
    let name = match name {
        "" => "_".to_owned(),
        name => name.to_ascii_lowercase(),
    };
    if name.len() > 128
        || !name.bytes().all(|b| {
            b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'-' | b'_' | b'.' | b'+')
        })
        || domain.is_empty()
        || domain
            .chars()
            .any(|c| c.is_whitespace() || "/?#:@\\%".contains(c))
    {
        return Err(Failure::Rejected);
    }
    let mut endpoint = https(&format!("https://{domain}/"))?;
    endpoint.set_path(&format!("/.well-known/lnurlp/{name}"));
    let canonical = format!("{name}@{}", endpoint.host_str().ok_or(Failure::Rejected)?);
    Ok((endpoint, canonical))
}
