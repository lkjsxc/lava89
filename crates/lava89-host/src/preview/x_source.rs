use super::{
    Preview, cache,
    fetch::{Body, MAX, Network},
    x_oembed, x_post,
};
use lava89_protocol::external_post::{RESPONSE_LIMIT, State, XStatus};
use std::{sync::Mutex, time::Duration};
use url::Url;

const SYNDICATION_DEADLINE: Duration = Duration::from_millis(3500);

#[derive(Default)]
pub struct Rate(Mutex<(u64, u8)>);

impl Rate {
    pub fn admit(&self, minute: u64) -> bool {
        let Ok(mut rate) = self.0.lock() else {
            return false;
        };
        if rate.0 != minute {
            *rate = (minute, 0);
        }
        if rate.1 == 30 {
            return false;
        }
        rate.1 += 1;
        true
    }
}

pub fn syndication(status: &XStatus<'_>) -> Option<Url> {
    let mut url = Url::parse("https://cdn.syndication.twimg.com/tweet-result").ok()?;
    url.query_pairs_mut()
        .append_pair("id", status.id)
        .append_pair("lang", "en")
        .append_pair("token", &widget_token(status.id)?);
    Some(url)
}

pub fn oembed(status: &XStatus<'_>) -> Option<Url> {
    let mut url = Url::parse("https://publish.x.com/oembed").ok()?;
    url.query_pairs_mut()
        .append_pair("url", &status.canonical())
        .append_pair("omit_script", "true")
        .append_pair("hide_thread", "true")
        .append_pair("dnt", "true");
    Some(url)
}

/// X's public widget sends the status id transformed into a base-36 token.
/// Match JavaScript's radix rounding at the input double's precision.
fn widget_token(id: &str) -> Option<String> {
    let number =
        (id.parse::<u64>().ok().filter(|id| *id > 0)? as f64 / 1e15) * std::f64::consts::PI;
    let mut integer = number.floor() as u32;
    let mut fraction = number.fract();
    let mut tolerance = (number.next_up() - number) / 2.0;
    let mut digits = Vec::new();
    while fraction >= tolerance {
        fraction *= 36.0;
        tolerance *= 36.0;
        let digit = fraction as u32;
        digits.push(digit);
        fraction -= f64::from(digit);
        if (fraction > 0.5 || (fraction == 0.5 && !digit.is_multiple_of(2)))
            && fraction + tolerance > 1.0
        {
            while digits.last() == Some(&35) {
                digits.pop();
            }
            if let Some(last) = digits.last_mut() {
                *last += 1;
            } else {
                integer += 1;
            }
            break;
        }
    }
    let mut prefix = Vec::new();
    while integer > 0 {
        prefix.push(integer % 36);
        integer /= 36;
    }
    Some(
        prefix
            .into_iter()
            .rev()
            .chain(digits)
            .filter(|digit| *digit != 0)
            .filter_map(|digit| char::from_digit(digit, 36))
            .collect(),
    )
}

/// Widget JSON first, then official oEmbed, within the caller's deadline and one shared byte budget.
pub(super) async fn preview(network: &Network, status: &XStatus<'_>) -> Preview {
    let mut budget = MAX;
    let mut redirects = 0;
    let mut post = None;
    if network.syndication_rate.admit(cache::now() / 60)
        && let Some(endpoint) = syndication(status)
        && let Ok(Ok((_, _, bytes))) = tokio::time::timeout(
            SYNDICATION_DEADLINE,
            network.get(endpoint, &mut budget, &mut redirects, Body::Provider),
        )
        .await
    {
        post = x_post::syndication(status, &bytes);
    }
    if post.is_none()
        && let Some(endpoint) = oembed(status)
        && let Ok((_, _, bytes)) = network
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

#[cfg(test)]
mod tests {
    use super::Rate;

    #[test]
    fn syndication_rate_is_shared_and_resets_in_the_next_minute() {
        let rate = Rate::default();
        assert!((0..30).all(|_| rate.admit(10)));
        assert!(!rate.admit(10));
        assert!(rate.admit(11));
    }
}
