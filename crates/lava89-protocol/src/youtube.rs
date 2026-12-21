//! YouTube video links in every common spelling, reduced to one video id and an optional start time.
use crate::external_post::{ExternalPost, Provider, State};
use url::Url;

/// One public video. The id is the lookup key; the start time and Shorts shape belong to the link.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct YouTubeVideo {
    pub id: String,
    /// Seconds from `t=`, `start=` or `#t=`, as in `90`, `90s` or `1h2m3s`.
    pub start: Option<u32>,
    /// A Shorts link: a vertical video.
    pub short: bool,
}

const HOSTS: [&str; 6] = [
    "youtube.com",
    "www.youtube.com",
    "m.youtube.com",
    "music.youtube.com",
    "youtube-nocookie.com",
    "www.youtube-nocookie.com",
];

impl YouTubeVideo {
    pub fn from_url(url: &Url) -> Option<Self> {
        if !matches!(url.scheme(), "http" | "https")
            || url.port().is_some()
            || !url.username().is_empty()
            || url.password().is_some()
        {
            return None;
        }
        let host = url.host_str()?;
        let mut path = url.path_segments()?.filter(|s| !s.is_empty());
        let (id, short) = if host == "youtu.be" {
            (path.next()?.to_owned(), false)
        } else if HOSTS.contains(&host) {
            match path.next()? {
                "watch" => (query(url, "v")?, false),
                "shorts" => (path.next()?.to_owned(), true),
                "live" | "embed" | "v" | "e" => (path.next()?.to_owned(), false),
                _ => return None,
            }
        } else {
            return None;
        };
        if path.next().is_some() || !video_id(&id) {
            return None;
        }
        let fragment = url.fragment().and_then(|f| f.strip_prefix("t="));
        let start = query(url, "t")
            .or_else(|| query(url, "start"))
            .or_else(|| fragment.map(str::to_owned))
            .and_then(|t| seconds(&t))
            .filter(|s| *s > 0);
        Some(Self { id, start, short })
    }

    /// The page the card opens: Shorts stay Shorts, and a start time is kept.
    pub fn canonical(&self) -> String {
        match (self.short, self.start) {
            (true, _) => format!("https://www.youtube.com/shorts/{}", self.id),
            (false, Some(t)) => format!("https://www.youtube.com/watch?v={}&t={t}s", self.id),
            (false, None) => format!("https://www.youtube.com/watch?v={}", self.id),
        }
    }

    pub fn state(&self, state: State) -> ExternalPost {
        ExternalPost {
            provider: Provider::YouTube,
            url: self.canonical(),
            state,
        }
    }
}

fn query(url: &Url, key: &str) -> Option<String> {
    url.query_pairs()
        .find(|(k, _)| k == key)
        .map(|(_, v)| v.into_owned())
}

/// Eleven characters of the URL-safe base64 alphabet.
pub fn video_id(id: &str) -> bool {
    id.len() == 11
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// `90`, `90s`, `2m`, `1h2m3s`; anything else is no start time.
fn seconds(text: &str) -> Option<u32> {
    if !text.is_empty() && text.bytes().all(|b| b.is_ascii_digit()) {
        return text.parse().ok();
    }
    let mut total: u32 = 0;
    let mut number = String::new();
    let mut last = 0;
    for c in text.chars() {
        if c.is_ascii_digit() {
            number.push(c);
            continue;
        }
        let (rank, unit) = match c {
            'h' => (1, 3600),
            'm' => (2, 60),
            's' => (3, 1),
            _ => return None,
        };
        if number.is_empty() || rank <= last {
            return None;
        }
        last = rank;
        let value: u32 = number.parse().ok()?;
        total = total.checked_add(value.checked_mul(unit)?)?;
        number.clear();
    }
    number.is_empty().then_some(total)
}

#[cfg(test)]
mod tests {
    use super::YouTubeVideo;
    use url::Url;

    fn video(url: &str) -> Option<YouTubeVideo> {
        YouTubeVideo::from_url(&Url::parse(url).unwrap_or_else(|_| unreachable!()))
    }

    #[test]
    fn every_common_spelling_names_one_video() {
        let id = "dQw4w9WgXcQ";
        for url in [
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            "https://youtube.com/watch?feature=share&v=dQw4w9WgXcQ&si=abc",
            "https://m.youtube.com/watch?v=dQw4w9WgXcQ",
            "https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=RD",
            "http://youtu.be/dQw4w9WgXcQ?si=xyz",
            "https://www.youtube.com/live/dQw4w9WgXcQ?feature=shared",
            "https://www.youtube.com/embed/dQw4w9WgXcQ",
            "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
            "https://www.youtube.com/v/dQw4w9WgXcQ",
        ] {
            let v = video(url);
            assert_eq!(
                v.as_ref()
                    .map(|v| (v.id.as_str(), v.start, v.short, v.canonical())),
                Some((
                    id,
                    None,
                    false,
                    "https://www.youtube.com/watch?v=dQw4w9WgXcQ".into()
                )),
                "{url}"
            );
        }
        let short =
            video("https://youtube.com/shorts/aqz-KE-bpKQ?si=1").unwrap_or_else(|| unreachable!());
        assert!(short.short);
        assert_eq!(
            short.canonical(),
            "https://www.youtube.com/shorts/aqz-KE-bpKQ"
        );
    }

    #[test]
    fn start_times_survive_in_each_form() {
        for (url, start) in [
            ("https://youtu.be/dQw4w9WgXcQ?t=90", 90),
            ("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1m30s", 90),
            ("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1h2m3s", 3723),
            ("https://www.youtube.com/embed/dQw4w9WgXcQ?start=42", 42),
            ("https://www.youtube.com/watch?v=dQw4w9WgXcQ#t=45s", 45),
        ] {
            assert_eq!(
                video(url).unwrap_or_else(|| unreachable!()).start,
                Some(start),
                "{url}"
            );
        }
        let v = video("https://youtu.be/dQw4w9WgXcQ?t=90s").unwrap_or_else(|| unreachable!());
        assert_eq!(
            v.canonical(),
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=90s"
        );
        for bad in ["m1", "1s2m", "1x", "", "0", "99999999999"] {
            let url = format!("https://youtu.be/dQw4w9WgXcQ?t={bad}");
            assert_eq!(
                video(&url).unwrap_or_else(|| unreachable!()).start,
                None,
                "{bad}"
            );
        }
    }

    #[test]
    fn other_pages_and_malformed_ids_are_not_videos() {
        for url in [
            "https://www.youtube.com/@RickAstleyYT",
            "https://www.youtube.com/playlist?list=PL1",
            "https://www.youtube.com/watch?v=short",
            "https://www.youtube.com/watch?v=dQw4w9WgXcQx",
            "https://www.youtube.com/shorts/aqz-KE-bpKQ/extra",
            "https://youtu.be/",
            "https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ",
            "https://www.youtube.com:8443/watch?v=dQw4w9WgXcQ",
            "https://user@www.youtube.com/watch?v=dQw4w9WgXcQ",
            "ftp://youtu.be/dQw4w9WgXcQ",
            "https://www.youtube.com/watch?v=dQw4w9WgX%21Q",
        ] {
            assert_eq!(video(url), None, "{url}");
        }
    }
}
