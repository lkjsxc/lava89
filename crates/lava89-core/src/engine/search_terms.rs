//! A search plan lives for one store scan. Resolve names once, before visiting any notes.
use super::{
    acts,
    protocol::{Query, SearchTerm, Source},
    rich,
    thread::answers,
};
use crate::store::Store;
use lava89_protocol::{NostrEvent, NostrFilter};
use std::cell::OnceCell;

pub(super) fn people(terms: &[SearchTerm]) -> impl Iterator<Item = (&str, &String)> {
    terms
        .iter()
        .filter(|t| matches!(t.key.as_str(), "from" | "to"))
        .flat_map(|t| t.values.iter().map(|v| (t.key.as_str(), v)))
}

pub(super) fn resolve(store: &Store, account: Option<&str>, value: &str) -> Vec<String> {
    if value.eq_ignore_ascii_case("me") {
        account.into_iter().map(str::to_owned).collect()
    } else if value.eq_ignore_ascii_case("follows") {
        account.and_then(|a| store.follows(a)).unwrap_or_default()
    } else {
        rich::resolve(store, value)
    }
}

pub(super) fn language(e: &NostrEvent, lang: &str) -> bool {
    e.tags.iter().any(|tag| {
        tag.first().is_some_and(|k| matches!(k.as_str(), "L" | "l"))
            && tag.get(1).is_some_and(|v| v.eq_ignore_ascii_case(lang))
    }) || (matches!(lang, "en" | "ja")
        && crate::reading::language_matches(&e.content, lang == "ja"))
}

pub(super) struct Plan(Vec<SearchTerm>);

impl Plan {
    pub(super) fn new(store: &Store, q: &Query) -> Self {
        let mut terms: Vec<SearchTerm> = Vec::new();
        for t in &q.filters.terms {
            let values: Vec<_> = match t.key.as_str() {
                "from" | "to" => t
                    .values
                    .iter()
                    .flat_map(|v| resolve(store, q.account.as_deref(), v))
                    .collect(),
                _ => t.values.iter().map(|v| v.to_lowercase()).collect(),
            };
            if matches!(t.key.as_str(), "from" | "is" | "lang")
                && let Some(group) = terms.iter_mut().find(|g| g.key == t.key && g.not == t.not)
            {
                group.values.extend(values);
            } else {
                terms.push(SearchTerm {
                    key: t.key.clone(),
                    not: t.not,
                    values,
                });
            }
        }
        Self(terms)
    }

    pub(super) fn matches(&self, store: &Store, event: &NostrEvent) -> bool {
        if self.0.is_empty() {
            return true;
        }
        let repost = acts::is_repost(event.kind);
        let target = repost
            .then(|| acts::target(event).and_then(|id| store.get(&id)))
            .flatten();
        let note = target.as_deref().unwrap_or(event);
        let text = OnceCell::new();
        // The signed wrapper supplies placement, author and routing tags. Content
        // conditions use the note the reader sees, never the wrapper's JSON. An
        // exclusion covers both, since the reader sees the note either way.
        self.0.iter().all(|t| {
            let tag = |e: &NostrEvent, name: &str, v: &str| {
                e.tags.iter().any(|tag| {
                    tag.first().is_some_and(|k| k == name)
                        && tag.get(1).is_some_and(|s| s.to_lowercase() == v)
                })
            };
            let routed = |e: &NostrEvent, v: &str| match (t.key.as_str(), v) {
                ("from", _) => e.pubkey == v,
                ("to", _) => tag(e, "p", v),
                ("tag", _) => tag(e, "t", v),
                ("is", "post") => matches!(e.kind, 1 | 1068) && !answers(e),
                ("is", "reply") => matches!(e.kind, 1 | 1111) && answers(e),
                ("is", "repost") => acts::is_repost(e.kind),
                ("is", "article") => e.kind == 30023,
                _ => false,
            };
            let at = event.created_at.saturating_mul(1000);
            t.values.iter().any(|v| match t.key.as_str() {
                "text" => text.get_or_init(|| note.content.to_lowercase()).contains(v),
                "from" | "to" | "tag" | "is" => {
                    routed(event, v) || t.not && repost && routed(note, v)
                }
                "has" => rich::has(note, v),
                "lang" => language(note, v),
                "since" => v.parse::<i128>().is_ok_and(|ms| i128::from(at) >= ms),
                "until" => v.parse::<i128>().is_ok_and(|ms| i128::from(at) <= ms),
                _ => false,
            }) != t.not
        })
    }
}

pub(super) fn positive_text(terms: &[SearchTerm]) -> impl Iterator<Item = &str> {
    terms
        .iter()
        .filter(|t| !t.not && t.key == "text" && t.values.len() == 1)
        .map(|t| t.values[0].as_str())
}

pub(super) fn narrow(store: &Store, q: &Query, f: &mut NostrFilter, local: bool) {
    let fields = &q.filters;
    let words = fields
        .text
        .iter()
        .map(String::as_str)
        .chain(fields.phrases.iter().flatten().map(String::as_str))
        .chain(positive_text(&fields.terms))
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    f.search = (!words.is_empty())
        .then_some(words)
        .or_else(|| q.target.clone());
    if fields.terms.is_empty() {
        return;
    }
    // Local matching is authoritative. The store's single mention index cannot
    // represent alternatives, and its exact tag comparison misses mixed case.
    let mut kinds: Vec<u64> = vec![];
    let mut from: Option<Vec<String>> = None;
    for term in fields.terms.iter().filter(|t| !t.not) {
        match term.key.as_str() {
            "from" | "to" if !local => {
                let keys = term
                    .values
                    .iter()
                    .flat_map(|v| resolve(store, q.account.as_deref(), v));
                if term.key == "from" {
                    from.get_or_insert_default().extend(keys);
                } else {
                    let recipients = f.tags.entry("p".into()).or_default();
                    let before = recipients.len();
                    recipients.extend(keys);
                    if recipients.len() == before {
                        f.authors = Some(vec![]);
                    }
                }
            }
            "is" => {
                for v in &term.values {
                    match v.as_str() {
                        "post" => kinds.extend([1, 1068]),
                        "reply" => kinds.extend([1, 1111]),
                        "article" => kinds.push(30023),
                        "repost" => kinds.push(6),
                        _ => (),
                    }
                }
            }
            "since" => {
                if let Some(ms) = term
                    .values
                    .iter()
                    .filter_map(|v| v.parse::<u64>().ok())
                    .min()
                {
                    f.since = Some(f.since.unwrap_or_default().max(ms.div_ceil(1000)));
                }
            }
            "until" => {
                if let Some(ms) = term
                    .values
                    .iter()
                    .filter_map(|v| v.parse::<u64>().ok())
                    .max()
                {
                    f.until = Some(f.until.unwrap_or(u64::MAX).min(ms / 1000));
                }
            }
            "tag" if !local => f
                .tags
                .entry("t".into())
                .or_default()
                .extend(term.values.clone()),
            _ => (),
        }
    }
    if !kinds.is_empty() {
        kinds.sort_unstable();
        kinds.dedup();
        if fields.show.as_deref() != Some("articles") {
            f.kinds = Some(kinds);
        }
    }
    if let Some(mut authors) = from {
        authors.sort();
        authors.dedup();
        if let Some(old) = &f.authors {
            authors.retain(|a| old.contains(a));
        }
        f.authors = Some(authors);
    }
}

/// A search for the notes of people of whom none is known. `wants_filters` drops its request.
pub(super) fn nobody(store: &Store, q: &Query) -> bool {
    if q.source != Source::Search {
        return false;
    }
    let mut f = NostrFilter::default();
    narrow(store, q, &mut f, false);
    f.authors.is_some_and(|authors| authors.is_empty())
}

#[cfg(test)]
#[path = "search_terms_test.rs"]
mod tests;
