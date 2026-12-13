//! Project the `badges` source into finished rows; the interface never parses
//! NIP-58. Checks are in engine/badges_check.rs; the words for them in
//! docs/badges.md.
use super::{Query, note};
use crate::engine::{
    Engine,
    badges::{self, Status, View},
    rows,
};
use lava89_nips::address::Coordinate;
use lava89_protocol::{AddressPointer, encode_naddr, nip58};
use serde_json::{Value, json};

fn naddr(address: &str) -> Option<String> {
    let c = Coordinate::parse(address).ok()?;
    encode_naddr(&AddressPointer {
        pubkey: c.pubkey,
        identifier: c.identifier,
        kind: u64::from(c.kind),
        relays: None,
    })
    .ok()
}

/// A badge as its definition describes it; the identifier stands in for a
/// name the definition does not give, or until the definition arrives.
fn badge(e: &Engine, address: &str, account: Option<&str>) -> Value {
    let issuer = nip58::issuer(address).unwrap_or_default();
    let identifier = address.get(71..).unwrap_or_default();
    let mut row = json!({
        "kind": "badge",
        "key": address,
        "address": address,
        "identifier": identifier,
        "issuer": note::author(&rows::author_for(&e.store, issuer, account)),
    });
    if let Some(naddr) = naddr(address) {
        row["naddr"] = json!(naddr);
    }
    if let Some(d) = badges::definition(&e.store, address) {
        row["defined"] = json!(true);
        for (field, value) in [
            ("name", d.name),
            ("description", d.description),
            ("image", d.image),
            ("thumb", d.thumb),
        ] {
            if let Some(value) = value {
                row[field] = json!(value);
            }
        }
    }
    row
}

pub(super) fn rows(e: &Engine, q: &Query) -> Vec<Value> {
    let Some(converted) = q.convert() else {
        return vec![];
    };
    let Some(view) = badges::view(&converted) else {
        return vec![];
    };
    let account = q.account.as_deref();
    let hidden = crate::engine::zap_flow::muted_people(&e.store, &converted, &e.private_lists);
    let person = |pubkey: &str| note::author(&rows::author_for(&e.store, pubkey, account));
    match &view {
        View::Holder(holder) => {
            let looked = |id: &str| e.network.lookup_complete(id) || e.network.lookup_failed(id);
            badges::held(&e.store, holder, &hidden, looked)
                .0
                .into_iter()
                .map(|item| {
                    let mut row = badge(e, &item.address, account);
                    row["status"] = json!(match item.status {
                        Status::Verified => "verified",
                        Status::Checking => "checking",
                        Status::Missing => "missing",
                    });
                    if let Some(place) = item.pinned {
                        row["pinned"] = json!(place);
                    }
                    if let Some(award) = item.award {
                        row["awardId"] = json!(award.id);
                        row["awardedAt"] = json!(award.created_at.saturating_mul(1000));
                    }
                    row
                })
                .collect()
        }
        View::Badge(address) => {
            let holders = badges::recipients(&e.store, &view, &hidden);
            let mut head = badge(e, address, account);
            head["holders"] = json!(holders.len());
            std::iter::once(head)
                .chain(holders.into_iter().map(|r| {
                    json!({
                        "kind": "badge-holder",
                        "key": format!("holder:{}", r.pubkey),
                        "at": r.at.saturating_mul(1000),
                        "person": person(&r.pubkey),
                        "awardId": r.award,
                    })
                }))
                .collect()
        }
        View::Following | View::Recent => {
            let follows: Vec<String> = account
                .and_then(|a| e.store.reader_follows(a))
                .map(|keys| keys.to_vec())
                .unwrap_or_default();
            badges::listed(&e.store, &view, &follows, &hidden)
                .into_iter()
                .map(|item| {
                    let mut row = badge(e, &item.address, account);
                    row["awardedAt"] = json!(item.at.saturating_mul(1000));
                    row["holders"] = json!(item.count);
                    row["recent"] =
                        Value::Array(item.holders.iter().take(5).map(|p| person(p)).collect());
                    row
                })
                .collect()
        }
    }
}
