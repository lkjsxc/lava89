//! Durable form of the answered-page ledger: one bounded JSON blob in `kv`.
use super::*;
use serde_json::{Value, json};

impl Network {
    pub fn answered_json(&mut self, now: u64) -> String {
        self.capture_answered(now);
        let rows: Vec<Value> = self
            .answered
            .records
            .iter()
            .map(|r| {
                let ids: Vec<_> = r
                    .page
                    .received
                    .iter()
                    .filter_map(|id| Some(json!([id, r.page.received.timestamp(id)?])))
                    .collect();
                json!({
                    "relay": r.page.relay,
                    "filter": lava89_protocol::filter_to_value(&r.page.page_filter),
                    "shard": r.page.shard.as_ref().map(|s| json!({"authors": s.authors, "fallback": s.fallback})),
                    "range": [r.range.start, r.range.end],
                    "at": r.at,
                    "idCount": r.page.received.len(),
                    "ids": ids,
                })
            })
            .collect();
        Value::Array(rows).to_string()
    }

    /// No migration: malformed or oversized state starts empty.
    pub fn restore_answered(&mut self, raw: &str, now: u64) {
        self.answered = Ledger::default();
        if raw.len() > MAX_BLOB {
            return;
        }
        let Ok(Value::Array(rows)) = serde_json::from_str::<Value>(raw) else {
            return;
        };
        for row in rows
            .into_iter()
            .take(MAX_RECORDS + super::counts::MAX_COUNTS)
        {
            let _ = self.restore_row(&row, now);
        }
    }

    fn restore_row(&mut self, row: &Value, now: u64) -> Option<()> {
        let relay = crate::engine::settings::strict_relay(row.get("relay")?.as_str()?)?;
        let filter = lava89_protocol::parse_filter_value(row.get("filter")?)?;
        let at = row.get("at")?.as_u64()?;
        if at > now || now - at > MAX_AGE_MS {
            return None;
        }
        let range = row.get("range")?.as_array()?;
        let range = range.first()?.as_u64()?..range.get(1)?.as_u64()?;
        let shard = match row.get("shard") {
            Some(Value::Object(shard)) => Some(author_shards::Shard {
                authors: shard
                    .get("authors")?
                    .as_array()?
                    .iter()
                    .map(|a| a.as_str().map(str::to_owned))
                    .collect::<Option<_>>()?,
                fallback: shard.get("fallback")?.as_bool()?,
            }),
            _ => None,
        };
        // A merged count can span many wire pages. MAX_BLOB bounds the whole
        // frontier. Older writers may have re-saved just its first 200 IDs.
        let ids = row.get("ids")?.as_array()?;
        let count = counts::stream(&filter);
        if !count && ids.len() > 200 {
            return None;
        }
        let received: Vec<(String, u64)> = ids
            .iter()
            .map(|pair| {
                let id = pair.get(0)?.as_str()?;
                let at = pair.get(1)?.as_u64()?;
                lava89_protocol::is_event_id(id).then(|| (id.to_owned(), at))
            })
            .collect::<Option<_>>()?;
        if range.start >= range.end || !stats_relay::public_filter(&filter) || filter.ids.is_some()
        {
            return None;
        }
        let page = page(relay, filter, shard, &received, at);
        if count && row.get("idCount")?.as_u64()? != page.received.len() as u64 {
            return None;
        }
        self.answered.insert(Record {
            family: family(&page.page_filter),
            shard: shard_key(page.shard.as_ref()),
            range,
            at,
            present: false,
            page,
        });
        Some(())
    }
}
