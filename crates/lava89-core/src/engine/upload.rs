//! Upload policy shared by browser effects and native regression tests.
use std::time::UNIX_EPOCH;
/// Leave 15 seconds for transport/dispatch before the page's 300-second watchdog.
pub const UPLOAD_BUDGET_MS: u64 = 285_000;
#[derive(Clone, Copy)]
pub struct Deadline(u64);
impl Deadline {
    pub fn new(now: u64) -> Self {
        Self(now.saturating_add(UPLOAD_BUDGET_MS))
    }
    pub fn within(now: u64, budget: u64) -> Self {
        Self(now.saturating_add(budget))
    }
    /// Every discovery, signer, HTTP body and processing pause spends one budget.
    pub fn wait(self, now: u64, cap_ms: u32) -> Result<u32, &'static str> {
        let remaining = self.0.saturating_sub(now).min(u64::from(cap_ms)) as u32;
        if remaining == 0 {
            Err("upload-timeout")
        } else {
            Ok(remaining)
        }
    }
    /// Wait the full requested pause and leave time to start the next request.
    pub fn pause(self, now: u64, delay: u64) -> Result<u32, &'static str> {
        let ms = u32::try_from(delay).map_err(|_| "upload-timeout")?;
        if self.wait(now, ms.saturating_add(1))? <= ms {
            return Err("upload-timeout");
        }
        Ok(ms)
    }
}
/// Fallback belongs to this attempt, independent of concurrent server verdicts.
#[derive(Debug, PartialEq, Eq)]
pub struct AttemptFailure {
    pub code: &'static str,
    pub fallback: bool,
}
impl AttemptFailure {
    pub fn transient(code: &'static str) -> Self {
        Self {
            code,
            fallback: true,
        }
    }
}
impl From<&'static str> for AttemptFailure {
    fn from(code: &'static str) -> Self {
        Self {
            code,
            fallback: false,
        }
    }
}
/// Only transient failures can resend a request or advance to another host.
pub fn status(status: u16) -> Result<(), AttemptFailure> {
    Err(match status {
        200..=202 => return Ok(()),
        402 => "upload-payment".into(),
        408 => AttemptFailure::transient("upload-timeout"),
        413 => "too-large".into(),
        401 | 403 => "rejected".into(),
        429 | 500..=599 => AttemptFailure::transient("upload-response"),
        _ => "upload-response".into(),
    })
}

pub fn retry_after_ms(value: &str, epoch_ms: u64) -> Option<u64> {
    let value = value.trim();
    if !value.is_empty() && value.bytes().all(|b| b.is_ascii_digit()) {
        // Even an overflowing server delay is longer than our entire budget.
        return Some(
            value
                .parse::<u64>()
                .unwrap_or(u64::MAX)
                .saturating_mul(1000),
        );
    }
    let date = httpdate::parse_http_date(value)
        .ok()?
        .duration_since(UNIX_EPOCH)
        .ok()?;
    Some(date.as_secs().saturating_mul(1000).saturating_sub(epoch_ms))
}

/// Two backoff pauses per request stage, bounded by the shared deadline.
#[derive(Default)]
pub struct Retry(usize);
impl Retry {
    pub fn delay(&mut self, deadline: Deadline, now: u64, retry_after: Option<u64>) -> Option<u32> {
        let backoff = *[500, 1000].get(self.0)?;
        let wait = deadline
            .pause(now, backoff.max(retry_after.unwrap_or_default()))
            .ok()?;
        self.0 += 1;
        Some(wait)
    }
}
#[derive(Debug)]
pub struct Unavailable {
    pub code: String,
    pub server: Option<String>,
}
