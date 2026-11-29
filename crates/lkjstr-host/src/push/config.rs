use lkjstr_protocol::normalize_relay_url;
use std::{env, io, net::SocketAddr, path::PathBuf};
use url::Url;

const DEFAULT_RELAYS: &str = "wss://relay.damus.io,wss://nos.lol,wss://relay.primal.net";

pub struct Config {
    pub bind: SocketAddr,
    pub(super) origin: String,
    pub(super) state: PathBuf,
    pub(super) relays: Vec<String>,
    pub(super) fixture: bool,
}

impl Config {
    pub fn from_env() -> io::Result<Self> {
        let invalid = || io::Error::other("invalid push configuration");
        let bind: SocketAddr = env::var("LKJSTR_PUSH_BIND")
            .unwrap_or_else(|_| "127.0.0.1:18881".into())
            .parse()
            .map_err(|_| invalid())?;
        let origin = Url::parse(
            &env::var("LKJSTR_PUSH_ORIGIN").unwrap_or_else(|_| "https://lkjstr.lkjsxc.com".into()),
        )
        .map_err(|_| invalid())?;
        // Fixture mode is available only when the canonical application origin is loopback.
        let fixture = loopback(&origin) && origin.scheme() == "http";
        let base = origin.origin().ascii_serialization();
        if !bind.ip().is_loopback()
            || (!fixture && origin.scheme() != "https")
            || origin.as_str() != format!("{base}/")
        {
            return Err(invalid());
        }
        let mut relays = Vec::new();
        for raw in env::var("LKJSTR_PUSH_RELAYS")
            .unwrap_or_else(|_| DEFAULT_RELAYS.into())
            .split(',')
        {
            let relay = normalize_relay_url(raw)
                .filter(|url| relay_url(url, fixture).is_some())
                .ok_or_else(invalid)?;
            if !relays.contains(&relay) {
                relays.push(relay);
            }
        }
        if relays.is_empty() || relays.len() > 8 {
            return Err(invalid());
        }
        Ok(Self {
            bind,
            origin: base,
            state: env::var_os("LKJSTR_PUSH_STATE").ok_or_else(invalid)?.into(),
            relays,
            fixture,
        })
    }
}

fn loopback(url: &Url) -> bool {
    matches!(url.host(), Some(url::Host::Ipv4(ip)) if ip.is_loopback())
        || matches!(url.host(), Some(url::Host::Ipv6(ip)) if ip.is_loopback())
}

fn no_credentials(url: &Url) -> bool {
    url.username().is_empty() && url.password().is_none() && url.fragment().is_none()
}

pub(super) fn relay_url(raw: &str, fixture: bool) -> Option<Url> {
    let url = Url::parse(raw).ok()?;
    let allowed = if fixture {
        url.scheme() == "ws" && loopback(&url)
    } else {
        url.scheme() == "wss"
            && url.port().is_none()
            && matches!(url.host(), Some(url::Host::Domain(_)))
    };
    (raw.len() <= 512 && allowed && no_credentials(&url)).then_some(url)
}

pub(super) fn endpoint(raw: &str, fixture: bool) -> Option<Url> {
    let url = Url::parse(raw).ok()?;
    let allowed = if fixture {
        url.scheme() == "http" && loopback(&url)
    } else {
        url.scheme() == "https"
            && url.port().is_none()
            && match url.host_str()? {
                "fcm.googleapis.com" | "updates.push.services.mozilla.com" => true,
                "jmt17.google.com" => url.path().starts_with("/fcm/send/"),
                host => {
                    host == "web.push.apple.com"
                        || host.ends_with(".web.push.apple.com")
                        || host.ends_with(".notify.windows.com")
                }
            }
    };
    (raw.len() <= 2048 && allowed && no_credentials(&url)).then_some(url)
}

#[cfg(test)]
mod tests {
    use super::endpoint;

    #[test]
    fn accepts_only_the_chromium_staging_push_route() {
        assert!(endpoint("https://jmt17.google.com/fcm/send/example", false).is_some());
        for rejected in [
            "https://jmt17.google.com/other/example",
            "https://other.google.com/fcm/send/example",
            "https://jmt17.google.com.example.org/fcm/send/example",
            "http://jmt17.google.com/fcm/send/example",
        ] {
            assert!(endpoint(rejected, false).is_none(), "{rejected}");
        }
    }

    #[test]
    fn accepts_only_https_wns_subdomains() {
        let raw = "https://wns2-par02p.notify.windows.com/w/?token=fixture";
        assert!(endpoint(raw, false).is_some_and(|url| url.query() == Some("token=fixture")));
        for rejected in [
            "http://wns2-par02p.notify.windows.com/w/?token=fixture",
            "https://notify.windows.com/w/?token=fixture",
            "https://evilnotify.windows.com/w/?token=fixture",
            "https://wns2-par02p.notify.windows.com.example.org/w/?token=fixture",
            "https://wns2-par02p.notify.windows.com:8443/w/?token=fixture",
        ] {
            assert!(endpoint(rejected, false).is_none(), "{rejected}");
        }
    }
}
