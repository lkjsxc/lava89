use crate::store::Query as StoreQuery;
use lava89_protocol::NostrFilter;

pub(super) fn store_query(filter: &NostrFilter, limit: usize) -> StoreQuery {
    StoreQuery {
        kinds: filter.kinds.clone().unwrap_or_default(),
        authors: filter
            .authors
            .clone()
            .map(|authors| authors.into_iter().collect()),
        mention: filter
            .tags
            .get("p")
            .and_then(|values| values.first())
            .cloned(),
        until: filter.until,
        limit,
        ..Default::default()
    }
}
