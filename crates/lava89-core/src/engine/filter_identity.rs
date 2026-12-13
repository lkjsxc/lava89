//! Exact filter identity: OR selector order/repetition is not another relay read.
use lava89_protocol::NostrFilter;

/// Preserve every predicate, bound and empty selector; only canonicalize OR sets.
pub(super) fn canonical(mut filter: NostrFilter) -> NostrFilter {
    fn set<T: Ord>(values: &mut Option<Vec<T>>) {
        if let Some(values) = values {
            values.sort_unstable();
            values.dedup();
        }
    }
    set(&mut filter.ids);
    set(&mut filter.authors);
    set(&mut filter.kinds);
    for values in filter.tags.values_mut() {
        values.sort_unstable();
        values.dedup();
    }
    filter
}

/// Whether `canonical` would return `filter` unchanged: every selector set sorted, no repeats.
pub(super) fn is_canonical(filter: &NostrFilter) -> bool {
    fn set<T: Ord>(values: Option<&[T]>) -> bool {
        values.is_none_or(|values| values.windows(2).all(|pair| pair[0] < pair[1]))
    }
    set(filter.ids.as_deref())
        && set(filter.authors.as_deref())
        && set(filter.kinds.as_deref())
        && filter.tags.values().all(|values| set(Some(values)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canonical_form_is_recognised_without_copying() {
        let unsorted = NostrFilter {
            authors: Some(vec!["b".into(), "a".into()]),
            kinds: Some(vec![1]),
            ..Default::default()
        };
        let repeated = NostrFilter {
            tags: [("e".into(), vec!["a".into(), "a".into()])].into(),
            ..Default::default()
        };
        for filter in [unsorted, repeated] {
            assert!(!is_canonical(&filter));
            assert!(is_canonical(&canonical(filter)));
        }
        assert!(is_canonical(&NostrFilter::default()));
        // Plans compare filters this way: equal sets in any order are one read, others are not.
        let same = crate::engine::network::want_key::same;
        let a = NostrFilter {
            authors: Some(vec!["a".into(), "b".into()]),
            ..Default::default()
        };
        let b = NostrFilter {
            authors: Some(vec!["b".into(), "a".into(), "b".into()]),
            ..Default::default()
        };
        let c = NostrFilter {
            authors: Some(vec!["a".into(), "c".into()]),
            ..Default::default()
        };
        assert!(same(&a, &b) && same(&b, &a));
        assert!(!same(&a, &c) && !same(&c, &b));
    }

    #[test]
    fn empty_selectors_remain_distinct_from_absent_selectors() {
        let absent = NostrFilter::default();
        for field in ["ids", "authors", "kinds", "tag"] {
            let mut empty = absent.clone();
            match field {
                "ids" => empty.ids = Some(vec![]),
                "authors" => empty.authors = Some(vec![]),
                "kinds" => empty.kinds = Some(vec![]),
                _ => {
                    empty.tags.insert("e".into(), vec![]);
                }
            }
            assert_eq!(canonical(empty.clone()), empty);
            assert_ne!(canonical(empty), canonical(absent.clone()), "{field}");
        }
    }

    #[test]
    fn structural_serving_identity_matches_encoded_identity() {
        let base = NostrFilter {
            ids: Some(vec!["b".into(), "a".into(), "a".into()]),
            authors: Some(vec!["f".into(), "c".into()]),
            kinds: Some(vec![6, 1, 6]),
            since: Some(0),
            until: Some(u64::MAX),
            limit: Some(200),
            search: Some("a\"\n".into()),
            tags: [("e".into(), vec!["z".into(), "a".into(), "z".into()])].into(),
        };
        let mut filters = vec![
            base.clone(),
            canonical(base.clone()),
            NostrFilter::default(),
        ];
        for change in 0..10 {
            let mut f = base.clone();
            match change {
                0 => f.ids = None,
                1 => f.ids = Some(vec![]),
                2 => f.authors = Some(vec!["f".into()]),
                3 => f.kinds = Some(vec![1]),
                4 => f.since = None,
                5 => f.until = Some(u64::MAX - 1),
                6 => f.limit = Some(0),
                7 => f.search = Some("".into()),
                8 => f.tags.clear(),
                _ => f.tags.entry("e".into()).or_default().push("b".into()),
            }
            filters.push(f);
        }
        for a in &filters {
            for b in &filters {
                let expected = crate::engine::network::want_key::key(a)
                    == crate::engine::network::want_key::key(b);
                assert_eq!(canonical(a.clone()) == canonical(b.clone()), expected);
                assert_eq!(
                    canonical(a.clone()).cmp(&canonical(b.clone())).is_eq(),
                    expected
                );
            }
        }
    }

    #[test]
    fn bounds_limits_search_and_prefixes_are_never_widened() {
        let original = NostrFilter {
            ids: Some(vec!["abcd".into(), "ab".into(), "abcd".into()]),
            authors: Some(vec!["ff".into(), "f".into()]),
            kinds: Some(vec![6, 1, 6]),
            since: Some(0),
            until: Some(10),
            limit: Some(0),
            search: Some(" exact Case ".into()),
            tags: [
                ("e".into(), vec!["z".into(), "a".into(), "z".into()]),
                ("p".into(), vec!["z".into()]),
            ]
            .into(),
        };
        let normalized = canonical(original.clone());
        assert_eq!(normalized.ids, Some(vec!["ab".into(), "abcd".into()]));
        assert_eq!(normalized.authors, Some(vec!["f".into(), "ff".into()]));
        assert_eq!(normalized.kinds, Some(vec![1, 6]));
        assert_eq!(normalized.tags["e"], vec!["a", "z"]);
        assert_eq!(normalized.tags["p"], vec!["z"]);
        assert_eq!(normalized.since, original.since);
        assert_eq!(normalized.until, original.until);
        assert_eq!(normalized.limit, original.limit);
        assert_eq!(normalized.search, original.search);
        assert_eq!(canonical(normalized.clone()), normalized);
    }
}
