//! Links to one niconico or Vimeo video, or one Bluesky post: the pages that draw as a provider card beside X and
//! YouTube (owner Post 346460: every outside embed should be shown well).
use crate::external_post::{ExternalPost, Provider, State};
use url::Url;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SiteLink {
    /// `sm9`, `so123`, `nm123` or a bare number, with an optional start in seconds.
    Niconico { id: String, start: Option<u32> },
    /// An unlisted video keeps the hash its owner shared.
    Vimeo { id: String, hash: Option<String> },
    /// The account is a handle or a DID, as the link wrote it.
    Bluesky { account: String, key: String },
}

impl SiteLink {
    pub fn from_url(url: &Url) -> Option<Self> {
        if !matches!(url.scheme(), "http" | "https")
            || url.port().is_some()
            || !url.username().is_empty()
            || url.password().is_some()
        {
            return None;
        }
        let path: Vec<&str> = url.path_segments()?.filter(|s| !s.is_empty()).collect();
        match (url.host_str()?, path.as_slice()) {
            ("nico.ms", [id])
            | ("www.nicovideo.jp" | "nicovideo.jp" | "sp.nicovideo.jp", ["watch", id])
            | ("embed.nicovideo.jp", ["watch", id]) => niconico(id, url),
            ("vimeo.com" | "www.vimeo.com", [id]) => vimeo(id, None),
            ("vimeo.com" | "www.vimeo.com", [id, hash]) => vimeo(id, Some((*hash).to_owned())),
            ("player.vimeo.com", ["video", id]) => vimeo(id, query(url, "h")),
            ("bsky.app", ["profile", account, "post", key]) => bluesky(account, key),
            _ => None,
        }
    }

    pub fn provider(&self) -> Provider {
        match self {
            Self::Niconico { .. } => Provider::Niconico,
            Self::Vimeo { .. } => Provider::Vimeo,
            Self::Bluesky { .. } => Provider::Bluesky,
        }
    }

    /// The page the card opens.
    pub fn canonical(&self) -> String {
        match self {
            Self::Niconico { id, start: None } => format!("https://www.nicovideo.jp/watch/{id}"),
            Self::Niconico { id, start: Some(s) } => {
                format!("https://www.nicovideo.jp/watch/{id}?from={s}")
            }
            Self::Vimeo { id, hash: None } => format!("https://vimeo.com/{id}"),
            Self::Vimeo { id, hash: Some(h) } => format!("https://vimeo.com/{id}/{h}"),
            Self::Bluesky { account, key } => {
                format!("https://bsky.app/profile/{account}/post/{key}")
            }
        }
    }

    pub fn state(&self, state: State) -> ExternalPost {
        ExternalPost {
            provider: self.provider(),
            url: self.canonical(),
            state,
        }
    }
}

fn digits(s: &str) -> bool {
    (1..=12).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_digit())
}

fn query(url: &Url, key: &str) -> Option<String> {
    url.query_pairs()
        .find(|(k, _)| k == key)
        .map(|(_, v)| v.into_owned())
}

fn niconico(id: &str, url: &Url) -> Option<SiteLink> {
    let number = ["sm", "so", "nm"]
        .iter()
        .find_map(|p| id.strip_prefix(p))
        .unwrap_or(id);
    digits(number).then(|| SiteLink::Niconico {
        id: id.to_owned(),
        start: query(url, "from")
            .and_then(|s| s.parse().ok())
            .filter(|s| *s > 0),
    })
}

fn vimeo(id: &str, hash: Option<String>) -> Option<SiteLink> {
    let known = hash
        .as_ref()
        .is_none_or(|h| (6..=20).contains(&h.len()) && h.bytes().all(|b| b.is_ascii_hexdigit()));
    (digits(id) && known).then(|| SiteLink::Vimeo {
        id: id.to_owned(),
        hash,
    })
}

fn bluesky(account: &str, key: &str) -> Option<SiteLink> {
    let plain = |s: &str, more: &[u8]| {
        !s.is_empty()
            && s.len() <= 253
            && s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || more.contains(&b))
    };
    let named = account.starts_with("did:") || account.contains('.');
    (named && plain(account, b".-:_") && plain(key, b"-_~.") && key.len() <= 64).then(|| {
        SiteLink::Bluesky {
            account: account.to_owned(),
            key: key.to_owned(),
        }
    })
}

#[cfg(test)]
mod tests {
    use super::SiteLink;
    use url::Url;

    fn canonical(url: &str) -> Option<String> {
        SiteLink::from_url(&Url::parse(url).unwrap_or_else(|_| unreachable!()))
            .map(|l| l.canonical())
    }

    #[test]
    fn each_spelling_names_one_page() {
        for (url, page) in [
            (
                "https://nico.ms/sm9?ref=share",
                "https://www.nicovideo.jp/watch/sm9",
            ),
            (
                "https://sp.nicovideo.jp/watch/so123?from=90",
                "https://www.nicovideo.jp/watch/so123?from=90",
            ),
            (
                "https://www.nicovideo.jp/watch/1173108780",
                "https://www.nicovideo.jp/watch/1173108780",
            ),
            (
                "https://vimeo.com/76979871?share=copy",
                "https://vimeo.com/76979871",
            ),
            (
                "https://vimeo.com/76979871/abcdef1234",
                "https://vimeo.com/76979871/abcdef1234",
            ),
            (
                "https://player.vimeo.com/video/76979871?h=abcdef1234",
                "https://vimeo.com/76979871/abcdef1234",
            ),
            (
                "https://bsky.app/profile/bsky.app/post/3l6oveex3ii2l",
                "https://bsky.app/profile/bsky.app/post/3l6oveex3ii2l",
            ),
            (
                "https://bsky.app/profile/did:plc:z72i7hdynmk6r22z27h6tvur/post/3l6oveex3ii2l",
                "https://bsky.app/profile/did:plc:z72i7hdynmk6r22z27h6tvur/post/3l6oveex3ii2l",
            ),
        ] {
            assert_eq!(canonical(url).as_deref(), Some(page), "{url}");
        }
    }

    #[test]
    fn other_pages_stay_ordinary_links() {
        for url in [
            "https://nico.ms/lv12345",
            "https://www.nicovideo.jp/user/4",
            "https://www.nicovideo.jp/watch/sm9x",
            "https://vimeo.com/staff",
            "https://vimeo.com/76979871/settings",
            "https://vimeo.com:8443/76979871",
            "https://bsky.app/profile/bsky.app",
            "https://bsky.app/profile/nobody/post/3l6",
            "https://bsky.app/profile/a.b/post/x%2F..",
            "https://evil.example/watch/sm9",
        ] {
            assert_eq!(canonical(url), None, "{url}");
        }
    }
}
