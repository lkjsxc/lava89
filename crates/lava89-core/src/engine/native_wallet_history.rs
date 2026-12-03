use super::*;
impl Ledger {
    pub fn history(&mut self, id: String, at: u64, content: &str, public: &[Vec<String>]) {
        let Ok(tags) = serde_json::from_str::<Vec<Vec<String>>>(content) else {
            self.partial = true;
            return;
        };
        let get = |name: &str| {
            tags.iter()
                .find(|t| t.first().is_some_and(|v| v == name))
                .and_then(|t| t.get(1))
        };
        let Some(direction) = get("direction").filter(|d| matches!(d.as_str(), "in" | "out"))
        else {
            self.partial = true;
            return;
        };
        let expired = get("status").is_some_and(|s| s == "expired")
            && direction == "in"
            && get("method").is_some_and(|m| m == "lightning");
        let Some(amount) = get("amount")
            .and_then(|n| n.parse::<u64>().ok())
            .filter(|n| {
                if expired {
                    *n == 0
                } else {
                    *n > 0 && *n <= MAX_AMOUNT
                }
            })
        else {
            self.partial = true;
            return;
        };
        let unit_name = get("unit").cloned().unwrap_or_else(sat);
        if !unit(&unit_name) {
            self.partial = true;
            return;
        }
        let redeemed: BTreeSet<_> = tags
            .iter()
            .chain(public)
            .filter(|t| {
                t.first().is_some_and(|v| v == "e")
                    && t.get(3).is_some_and(|v| v == "redeemed")
                    && t.get(1).is_some_and(|v| lava89_protocol::is_event_id(v))
            })
            .map(|t| t[1].clone())
            .collect();
        self.activity.push(Activity {
            id,
            at: at.saturating_mul(1000),
            direction: direction.clone(),
            amount,
            unit: unit_name,
            redeemed: redeemed.into_iter().collect(),
            method: get("method").filter(|m| *m == "lightning").cloned(),
            fee: get("fee")
                .and_then(|f| f.parse::<u64>().ok())
                .filter(|f| *f <= MAX_AMOUNT && direction == "out"),
            status: expired.then(|| "expired".into()),
            recipient: get("p")
                .filter(|p| direction == "out" && lava89_protocol::is_pubkey(p))
                .cloned(),
        });
    }
}
