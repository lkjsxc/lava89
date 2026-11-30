use super::{Branch, MAX_WANTS};

pub(super) fn intersection(
    left: Vec<Branch>,
    right: Vec<Branch>,
) -> Result<Vec<Branch>, &'static str> {
    let mut combined = Vec::new();
    for a in left {
        for b in &right {
            if let Some(branch) = cross(a.clone(), b.clone()) {
                combined.push(branch);
                if combined.len() > MAX_WANTS {
                    return Err("wants");
                }
            }
        }
    }
    Ok(combined)
}

fn intersect<T: PartialEq>(left: Option<Vec<T>>, right: Option<Vec<T>>) -> Option<Vec<T>> {
    match (left, right) {
        (Some(mut a), Some(b)) => {
            a.retain(|item| b.contains(item));
            Some(a)
        }
        (a, b) => a.or(b),
    }
}

pub(super) fn cross(mut a: Branch, b: Branch) -> Option<Branch> {
    let f = &mut a.filter;
    let g = b.filter;
    f.ids = intersect(f.ids.take(), g.ids);
    f.authors = intersect(f.authors.take(), g.authors);
    f.kinds = intersect(f.kinds.take(), g.kinds);
    a.relays = intersect(a.relays.take(), b.relays);
    f.since = f.since.max(g.since);
    f.until = match (f.until, g.until) {
        (Some(a), Some(b)) => Some(a.min(b)),
        (a, b) => a.or(b),
    };
    f.limit = f.limit.or(g.limit);
    if let Some(search) = g.search {
        if f.search
            .as_ref()
            .is_some_and(|previous| previous != &search)
        {
            a.extra.push(lkjstr_protocol::NostrFilter {
                search: Some(search),
                ..Default::default()
            });
        } else {
            f.search = Some(search);
        }
    }
    for (key, values) in g.tags {
        if let Some(previous) = f.tags.get(&key) {
            // Two values can match two separate tags on a single event.
            if previous != &values {
                a.extra.push(lkjstr_protocol::NostrFilter {
                    tags: [(key, values)].into(),
                    ..Default::default()
                });
            }
        } else {
            f.tags.insert(key, values);
        }
    }
    if f.ids.as_ref().is_some_and(Vec::is_empty)
        || f.authors.as_ref().is_some_and(Vec::is_empty)
        || f.kinds.as_ref().is_some_and(Vec::is_empty)
        || a.relays.as_ref().is_some_and(Vec::is_empty)
        || f.since
            .zip(f.until)
            .is_some_and(|(since, until)| since > until)
    {
        return None;
    }
    a.extra.extend(b.extra);
    a.without.extend(b.without);
    Some(a)
}
