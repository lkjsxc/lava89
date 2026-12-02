//! Device-local cumulative Nostr WebSocket text payloads, not TLS/frame overhead.
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub const KEY: &str = "relay-traffic-v1";
const MAX_RELAYS: usize = 512;
const OTHER: &str = "other-relays";

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Counts {
    pub bytes_in: u64,
    pub bytes_out: u64,
    pub events_received: u64,
    pub events_sent: u64,
}
impl Counts {
    fn add(&mut self, other: Self) {
        self.bytes_in = self.bytes_in.saturating_add(other.bytes_in);
        self.bytes_out = self.bytes_out.saturating_add(other.bytes_out);
        self.events_received = self.events_received.saturating_add(other.events_received);
        self.events_sent = self.events_sent.saturating_add(other.events_sent);
    }
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Traffic {
    pub started_at: u64,
    pub total: Counts,
    relays: BTreeMap<String, Counts>,
}
impl Traffic {
    pub fn new(started_at: u64) -> Self {
        Self {
            started_at,
            total: Counts::default(),
            relays: BTreeMap::new(),
        }
    }
    pub fn restore(raw: Option<&str>, now: u64) -> Self {
        raw.filter(|raw| raw.len() <= 2 * 1024 * 1024)
            .and_then(|raw| serde_json::from_str::<Self>(raw).ok())
            .filter(|value| value.relays.len() <= MAX_RELAYS + 1)
            .unwrap_or_else(|| Self::new(now))
    }
    pub fn record(&mut self, relay: &str, text: &str, sent: bool) {
        let bytes = text.len() as u64;
        let event = u64::from(
            text.trim_start()
                .strip_prefix('[')
                .is_some_and(|rest| rest.trim_start().starts_with("\"EVENT\"")),
        );
        let counts = if sent {
            Counts {
                bytes_out: bytes,
                events_sent: event,
                ..Counts::default()
            }
        } else {
            Counts {
                bytes_in: bytes,
                events_received: event,
                ..Counts::default()
            }
        };
        self.total.add(counts);
        if let Some(row) = self.relays.get_mut(relay) {
            row.add(counts);
            return;
        }
        // Never store credentials, query parameters, or arbitrary invalid addresses.
        let key = super::settings::strict_relay(relay).unwrap_or_else(|| OTHER.into());
        let key = if self.relays.len() >= MAX_RELAYS && !self.relays.contains_key(&key) {
            OTHER.into()
        } else {
            key
        };
        self.relays.entry(key).or_default().add(counts);
    }
    pub fn view(&self) -> serde_json::Value {
        use serde_json::json;
        let relays = self
            .relays
            .iter()
            .map(|(url, counts)| {
                let mut row = serde_json::to_value(counts).unwrap_or_default();
                row["url"] = json!(url);
                row
            })
            .collect::<Vec<_>>();
        json!({"startedAt": self.started_at, "total": self.total, "relays": relays})
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn traffic_reload_reset_and_utf8_payload_counts() {
        let mut t = Traffic::new(42);
        let relay = "wss://relay.example/";
        let incoming = r#"["EVENT","sub",{"content":"日本語"}]"#;
        let outgoing = r#"["EVENT",{"content":"hi"}]"#;
        t.record(relay, incoming, false);
        t.record(relay, outgoing, true);
        t.record(relay, " [ \"EOSE\",\"sub\"]", false);
        let raw = serde_json::to_string(&t).unwrap();
        let restored = Traffic::restore(Some(&raw), 100);
        assert_eq!(t.view(), restored.view());
        assert_eq!(
            restored.total.bytes_in,
            (incoming.len() + " [ \"EOSE\",\"sub\"]".len()) as u64
        );
        assert_eq!(restored.total.bytes_out, outgoing.len() as u64);
        assert_eq!(restored.total.events_received, 1);
        assert_eq!(restored.total.events_sent, 1);
        let reset = Traffic::new(100);
        assert_eq!(reset.total, Counts::default());
        assert_eq!(reset.started_at, 100);
        assert_eq!(reset.view()["relays"], serde_json::json!([]));
    }
}
