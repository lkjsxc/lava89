//! Public incoming-row projection from validated events and local profile metadata.
use super::*;
use lava89_core::engine::native_wallet as wallet;
use lava89_protocol::NostrEvent;

pub(super) fn incoming(
    account: &str,
    loaded: &read::Loaded,
    events: &BTreeMap<String, NostrEvent>,
    pending: Option<&journal::Journal>,
) -> Vec<Value> {
    let redeemed = receive::redeemed(loaded);
    let mut rows = Vec::new();
    for event in events.values() {
        let Some(n) = wallet::nutzap(event, account, &loaded.info) else {
            continue;
        };
        let phase = if redeemed.contains(&n.id) {
            "redeemed"
        } else if pending.is_some_and(|j| j.kind() == "redeem" && j.event == n.id) {
            "pending"
        } else {
            "unverified"
        };
        rows.push(json!({"event":n.id,"sender":n.sender,"at":n.at,"mint":n.mint,"unit":"sat","amount":n.amount,"phase":phase}));
    }
    rows.sort_by(|a, b| {
        b["at"]
            .as_u64()
            .cmp(&a["at"].as_u64())
            .then_with(|| a["event"].as_str().cmp(&b["event"].as_str()))
    });
    rows
}

pub(super) fn incoming_authors(host: &Host, rows: &mut [Value]) {
    for row in rows {
        if let Some(sender) = row["sender"].as_str() {
            let author = lava89_core::engine::rows::author(&host.engine.store, sender);
            row["author"] = lava89_core::engine::wire::note::author(&author);
        }
    }
}

pub(super) fn add_proofs(
    loaded: &mut read::Loaded,
    j: &journal::Journal,
) -> Result<(), &'static str> {
    if j.proofs.is_some() && receive::trusted(loaded, j) {
        let id = j
            .publication
            .as_ref()
            .and_then(|p| p.first())
            .map(|p| p.id.clone())
            .unwrap_or_else(|| j.event.clone());
        loaded.ledger.token(id, &j.token()?);
    }
    Ok(())
}
