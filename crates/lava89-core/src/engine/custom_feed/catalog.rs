use super::{MAX_BYTES, compile, lists::address_filter};
use crate::{
    engine::{Query, protocol::Filters, settings::strict_relay},
    store::{Event, Store},
};
use lava89_nips::address::Coordinate;
use lava89_protocol::{AddressPointer, NostrEvent, NostrFilter, encode_naddr};
use serde_json::{Value, json};

pub(in crate::engine) const KIND: u64 = 31890;

pub(in crate::engine) fn filter(query: &Query) -> NostrFilter {
    let mut filter = NostrFilter {
        kinds: Some(vec![KIND]),
        limit: Some(100),
        ..Default::default()
    };
    match &query.target {
        Some(id) if lava89_protocol::is_event_id(id) => filter.ids = Some(vec![id.clone()]),
        Some(address) => {
            if let Ok(coordinate) = Coordinate::parse(address)
                && u64::from(coordinate.kind) == KIND
            {
                return address_filter(&coordinate);
            }
            filter.ids = Some(vec![]);
        }
        None => filter.authors = Some(query.account.iter().cloned().collect()),
    }
    filter
}

fn tag<'a>(event: &'a NostrEvent, name: &str) -> Option<&'a str> {
    event
        .tags
        .iter()
        .find(|fields| fields.first().is_some_and(|key| key == name))
        .and_then(|fields| fields.get(1))
        .map(String::as_str)
}

pub(in crate::engine) fn row(event: &NostrEvent, store: &Store) -> Option<Value> {
    if event.kind != KIND {
        return None;
    }
    let title = tag(event, "title")?.trim();
    let d = tag(event, "d")?;
    let text = tag(event, "feed")?;
    if title.is_empty() || text.len() > MAX_BYTES {
        return None;
    }
    let expression: Value = serde_json::from_str(text).ok()?;
    if !expression
        .as_array()
        .and_then(|parts| parts.first())
        .is_some_and(Value::is_string)
    {
        return None;
    }
    let relays = store
        .seen_on(&event.id)
        .iter()
        .filter_map(|url| strict_relay(url))
        .filter(|url| url.len() <= usize::from(u8::MAX))
        .take(3)
        .collect();
    let pointer = AddressPointer {
        kind: KIND,
        pubkey: event.pubkey.clone(),
        identifier: d.to_owned(),
        relays: Some(relays),
    };
    Some(
        json!({ "address": encode_naddr(&pointer).ok()?, "identifier": d,
        "json": text, "title": title.chars().take(100).collect::<String>() }),
    )
}

pub(in crate::engine) fn tags(
    store: &Store,
    account: &str,
    identifier: String,
    title: String,
    expression: Value,
) -> Result<Vec<Vec<String>>, &'static str> {
    let title = title.trim();
    if identifier.is_empty()
        || identifier.len() > 64
        || identifier.chars().any(char::is_control)
        || title.is_empty()
        || title.chars().count() > 100
        || title.chars().any(char::is_control)
    {
        return Err("rejected");
    }
    let query = Query {
        account: Some(account.to_owned()),
        filters: Filters {
            custom_feed: Some(expression.clone()),
            ..Filters::default()
        },
        ..Query::default()
    };
    if compile(store, &query).error.is_some() {
        return Err("rejected");
    }
    Ok(vec![
        vec!["d".into(), identifier],
        vec!["title".into(), title.into()],
        vec!["feed".into(), expression.to_string()],
    ])
}

pub(in crate::engine) fn current(
    store: &Store,
    author: &str,
    tags: &[Vec<String>],
) -> Option<Event> {
    let identifier = tags
        .iter()
        .find(|tag| tag.first().is_some_and(|name| name == "d"))?
        .get(1)?;
    store.addressed(&Coordinate::parse(&format!("{KIND}:{author}:{identifier}")).ok()?)
}
