//! One six-second budget and 512 KiB across redirects, page and oEmbed discovery.
use super::{Preview, cache, metadata, security, x_media, x_oembed, x_post, x_source};
use lava89_protocol::external_post::{RESPONSE_LIMIT, State, XStatus};
use std::time::Duration;
use url::Url;
pub const MAX: usize = 512 * 1024;
pub(super) const DEADLINE: Duration = Duration::from_secs(6);
const SYNDICATION_DEADLINE: Duration = Duration::from_millis(3500);

#[derive(Clone, Copy)]
enum Body {
    Page,
    Provider,
    Image,
}

impl Body {
    fn accept(self) -> &'static str {
        match self {
            Self::Page => "text/html, application/json",
            Self::Provider => "application/json",
            Self::Image => "image/jpeg, image/png, image/webp, image/gif",
        }
    }
    fn permits(self, mime: &str) -> bool {
        let kind = mime.split(';').next().unwrap_or_default().trim();
        match self {
            Self::Page => matches!(
                kind,
                "text/html" | "application/json" | "application/xhtml+xml"
            ),
            Self::Provider => kind == "application/json",
            Self::Image => matches!(
                kind,
                "image/jpeg" | "image/png" | "image/webp" | "image/gif"
            ),
        }
    }
    fn redirect(self, previous: &Url, next: &Url) -> bool {
        match self {
            Self::Page => true,
            Self::Provider => next.origin() == previous.origin(),
            Self::Image => false,
        }
    }
}
#[derive(Default)]
pub struct Network {
    #[cfg(test)]
    endpoint: Option<std::net::SocketAddr>,
    syndication_rate: x_source::Rate,
}
impl Network {
    #[cfg(test)]
    pub fn with_endpoint(endpoint: Option<std::net::SocketAddr>) -> Self {
        Self {
            endpoint,
            ..Self::default()
        }
    }

    async fn get(
        &self,
        mut url: Url,
        budget: &mut usize,
        redirects: &mut usize,
        body: Body,
    ) -> Result<(Url, String, Vec<u8>), ()> {
        for _ in 0..=3 {
            security::target(url.as_str())?;
            #[cfg(test)]
            let fixture = self.endpoint.filter(|_| {
                matches!(
                    url.host_str(),
                    Some(
                        "public.test"
                            | "cdn.syndication.twimg.com"
                            | "publish.x.com"
                            | x_media::CDN
                    )
                )
            });
            #[cfg(not(test))]
            let fixture: Option<std::net::SocketAddr> = None;
            let (address, addresses) = if let Some(endpoint) = fixture {
                let mut address = Url::parse(&format!("http://{endpoint}")).map_err(|_| ())?;
                address.set_path(url.path());
                address.set_query(url.query());
                (address, Vec::new())
            } else {
                (url.clone(), security::resolve(&url).await?)
            };
            let client = reqwest::Client::builder()
                .no_proxy()
                .redirect(reqwest::redirect::Policy::none())
                .connect_timeout(Duration::from_secs(3))
                .timeout(DEADLINE)
                .user_agent("PagePreview/1.0")
                .referer(false)
                .resolve_to_addrs(url.host_str().ok_or(())?, &addresses)
                .build()
                .map_err(|_| ())?;
            let mut response = client
                .get(address)
                .header("Accept", body.accept())
                .header("Accept-Encoding", "identity")
                .send()
                .await
                .map_err(|_| ())?;
            if response.status().is_redirection() {
                if *redirects >= 3 {
                    return Err(());
                }
                *redirects += 1;
                let location = response
                    .headers()
                    .get("location")
                    .ok_or(())?
                    .to_str()
                    .map_err(|_| ())?;
                let next = url.join(location).map_err(|_| ())?;
                if !body.redirect(&url, &next) {
                    return Err(());
                }
                url = next;
                continue;
            }
            if !response.status().is_success()
                || response
                    .content_length()
                    .is_some_and(|n| n > *budget as u64)
            {
                return Err(());
            }
            let mime = response
                .headers()
                .get("content-type")
                .and_then(|v| v.to_str().ok())
                .unwrap_or("")
                .to_owned();
            if !body.permits(&mime) {
                return Err(());
            }
            let mut bytes = Vec::new();
            while let Some(chunk) = response.chunk().await.map_err(|_| ())? {
                if chunk.len() > *budget {
                    return Err(());
                }
                *budget -= chunk.len();
                bytes.extend_from_slice(&chunk);
            }
            return Ok((url, mime, bytes));
        }
        Err(())
    }
    pub async fn preview(&self, url: &Url) -> Result<Preview, ()> {
        if let Some(status) = XStatus::from_url(url) {
            return Ok(tokio::time::timeout(DEADLINE, self.x_preview(&status))
                .await
                .unwrap_or_else(|_| x_post::preview(status.state(State::Unavailable))));
        }
        tokio::time::timeout(DEADLINE, self.load(url))
            .await
            .map_err(|_| ())?
    }
    pub async fn image(&self, url: Url) -> Result<(String, Vec<u8>), ()> {
        let mut budget = x_media::MAX_IMAGE;
        let mut redirects = 0;
        let (_, mime, bytes) = tokio::time::timeout(
            DEADLINE,
            self.get(url, &mut budget, &mut redirects, Body::Image),
        )
        .await
        .map_err(|_| ())??;
        Ok((
            mime.split(';').next().unwrap_or_default().trim().into(),
            bytes,
        ))
    }
    async fn x_preview(&self, status: &XStatus<'_>) -> Preview {
        let mut budget = MAX;
        let mut redirects = 0;
        let mut post = None;
        if self.syndication_rate.admit(cache::now() / 60)
            && let Some(endpoint) = x_source::syndication(status)
            && let Ok(Ok((_, _, bytes))) = tokio::time::timeout(
                SYNDICATION_DEADLINE,
                self.get(endpoint, &mut budget, &mut redirects, Body::Provider),
            )
            .await
        {
            post = x_post::syndication(status, &bytes);
        }
        if post.is_none()
            && let Some(endpoint) = x_source::oembed(status)
            && let Ok((_, _, bytes)) = self
                .get(endpoint, &mut budget, &mut redirects, Body::Provider)
                .await
        {
            post = x_oembed::parse(status, &bytes);
        }
        let mut post = post.unwrap_or_else(|| status.state(State::Unavailable));
        let answer = x_post::preview(post.clone());
        // Bound serialized JSON too, including JSON escapes and cache bookkeeping.
        if serde_json::to_vec(&answer).is_ok_and(|bytes| bytes.len() <= RESPONSE_LIMIT - 128) {
            return answer;
        }
        post.state = match post.state {
            State::Ready(mut data) | State::Partial(mut data) => {
                data.quote = None;
                State::Partial(data)
            }
            state => state,
        };
        let answer = x_post::preview(post);
        if serde_json::to_vec(&answer).is_ok_and(|bytes| bytes.len() <= RESPONSE_LIMIT - 128) {
            answer
        } else {
            x_post::preview(status.state(State::Unavailable))
        }
    }
    async fn load(&self, url: &Url) -> Result<Preview, ()> {
        let mut budget = MAX;
        let mut redirects = 0;
        let (final_url, mime, bytes) = self
            .get(url.clone(), &mut budget, &mut redirects, Body::Page)
            .await?;
        let html = metadata::decode(&bytes, &mime);
        // Do not hold the non-Send DOM across an await.
        let (mut preview, discovery) = metadata::page(&final_url, &html);
        if preview.title.is_empty()
            && let Some(endpoint) = discovery
            && let Ok((_, _, bytes)) = self
                .get(endpoint, &mut budget, &mut redirects, Body::Page)
                .await
            && let Ok(found) = metadata::oembed(&final_url, &bytes)
        {
            preview = found;
        }
        if preview.title.is_empty() {
            preview.title = metadata::html_title(&html);
        }
        if preview.title.is_empty() && preview.description.is_empty() && preview.image_url.is_none()
        {
            return Err(());
        }
        Ok(preview)
    }
}
