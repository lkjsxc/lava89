//! Resolve every hop once, reject mixed answers, and pin the checked socket addresses.
#[cfg(test)]
pub(super) use crate::outbound::checked;
pub(super) use crate::outbound::{public, resolve};
use std::net::IpAddr;
use url::Url;
pub fn target(raw: &str) -> Result<Url, ()> {
    if raw.len() > 4096 {
        return Err(());
    }
    let mut u = Url::parse(raw).map_err(|_| ())?;
    if !matches!(u.scheme(), "http" | "https")
        || !matches!(u.port_or_known_default(), Some(80 | 443))
        || !u.username().is_empty()
        || u.password().is_some()
        || u.host_str().is_none()
    {
        return Err(());
    }
    u.set_fragment(None);
    if let Some(ip) = u
        .host_str()
        .and_then(|h| h.trim_matches(['[', ']']).parse::<IpAddr>().ok())
        && !public(ip)
    {
        return Err(());
    }
    Ok(u)
}
