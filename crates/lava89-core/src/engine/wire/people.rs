//! Person and profile rows, including the device directory and its six ranked suggestions.
use super::Query;
use crate::engine::{Engine, mention_people, rows};
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashSet};
use unicode_normalization::UnicodeNormalization;
fn fold(s: &str) -> String {
    s.nfkc().collect::<String>().to_lowercase()
}
pub(super) fn people(e: &Engine, q: &Query, weight: impl Fn(&str) -> u64) -> Vec<Value> {
    let store = &e.store;
    let names = crate::engine::petnames::names(store, q.account.as_deref());
    if q.authors.is_none() && q.reference.is_none() && q.text.as_deref() == Some("") {
        return mention_people::context(store, q.account.as_deref(), q.id.as_deref(), &weight)
            .into_iter()
            .map(|p| person(e, &p, q.account.as_deref(), weight(&p)))
            .collect();
    }
    let followed = q
        .account
        .as_deref()
        .and_then(|a| store.reader_follows(a))
        .unwrap_or_default();
    let follows: HashSet<_> = followed.iter().map(String::as_str).collect();
    let thread: HashSet<_> =
        q.id.as_deref()
            .map(|id| store.thread(id))
            .unwrap_or_default()
            .into_iter()
            .map(|ev| ev.pubkey.clone())
            .collect();
    let rank = |key: &str| {
        if follows.contains(key) {
            0
        } else if thread.contains(key) {
            1
        } else {
            2
        }
    };
    let mut keys = if let Some(authors) = &q.authors {
        authors.iter().take(32).cloned().collect::<Vec<_>>()
    } else if let Some(reference) = &q.reference {
        match lava89_protocol::decode_nip19(reference.strip_prefix("nostr:").unwrap_or(reference)) {
            Some(lava89_protocol::NostrEntity::Npub(p)) => vec![p],
            Some(lava89_protocol::NostrEntity::Nprofile(p)) => vec![p.pubkey],
            _ => store.query_name(reference).into_iter().collect(),
        }
    } else {
        let needle = fold(q.text.as_deref().unwrap_or(""));
        if needle.is_empty() {
            return vec![];
        }
        // Scan the bounded retained metadata index, not just the newest 6000
        // materialized events. Keep at most six matches, ranked by context.
        let mut chosen = BTreeMap::new();
        for (key, profile) in store.profile_entries() {
            if [
                names.get(key).map(String::as_str).unwrap_or_default(),
                profile.display_name.as_str(),
                profile.name.as_str(),
                profile.nip05.strip_prefix("_@").unwrap_or(&profile.nip05),
            ]
            .iter()
            .any(|s| fold(s).contains(&needle))
            {
                chosen.insert(
                    (rank(key), fold(profile.label().unwrap_or_default()), key),
                    key,
                );
                if chosen.len() > 6 {
                    chosen.pop_last();
                }
            }
        }
        for (key, name) in names.iter() {
            if fold(name).contains(&needle) && store.profile(key).is_none() {
                chosen.insert((rank(key), fold(name), key.as_str()), key.as_str());
                if chosen.len() > 6 {
                    chosen.pop_last();
                }
            }
        }
        chosen.into_values().map(str::to_owned).collect()
    };
    keys.sort_by_key(|key| {
        (
            rank(key),
            fold(
                &store
                    .profile(key)
                    .and_then(|p| p.label().map(str::to_owned))
                    .unwrap_or_default(),
            ),
            key.clone(),
        )
    });
    keys.dedup();
    keys.into_iter()
        .take(if q.authors.is_some() { 32 } else { 6 })
        .map(|p| person(e, &p, q.account.as_deref(), weight(&p)))
        .collect()
}

pub(super) fn person(e: &Engine, p: &str, account: Option<&str>, weight: u64) -> Value {
    let followed = account
        .and_then(|a| e.store.reader_follows(a))
        .is_some_and(|f| f.iter().any(|key| key == p));
    person_with_follow(e, p, account, weight, followed)
}
pub(super) fn person_with_follow(
    e: &Engine,
    p: &str,
    account: Option<&str>,
    weight: u64,
    followed: bool,
) -> Value {
    let store = &e.store;
    json!({"kind":"person","key":p,"weight":weight,"author":super::note::author(&rows::author_for(store,p,account)),
        "about":store.profile(p).map(|p|p.about.lines().next().unwrap_or("").chars().take(160).collect::<String>()).unwrap_or_default(),
        "followed":followed,"followsYou":store.follow_keys(p).is_some_and(|f|account.is_some_and(|a|f.iter().any(|key|key==a))),"self":account==Some(p)})
}
pub(super) fn profile(e: &Engine, p: &str, account: Option<&str>, weight: u64) -> Value {
    use crate::content::Segment::*;
    let store = &e.store;
    let a = rows::author_for(store, p, account);
    let mut result = person(e, p, account, weight);
    result["kind"] = json!("profile");
    result["key"] = json!(format!("profile:{p}"));
    let meta = store.profile(p).unwrap_or_default();
    let metadata = store.replaceable(p, 0);
    if account == Some(p) && e.writable_profile_account.as_deref() == account {
        result["edit"] = crate::store::Profile::edit_fields(
            metadata.as_ref().map(|event| event.content.as_str()),
        );
    }
    let emoji = metadata
        .as_ref()
        .map(|event| rows::event_emoji(event))
        .unwrap_or_default();
    let segments = crate::content::segments(&meta.about, &emoji)
        .into_iter()
        .map(|s| match s {
            Text(text) => json!({"k":"text","text":text}),
            Link(url) => super::note::link(&url),
            Mention(key) => super::note::mention(&rows::author_for(store, &key, account)),
            Quote { id, reference, .. } => {
                super::references::inline_note(Some(store), &id, reference.as_deref())
            }
            Written(text) => super::references::written(&text),
            Ref(bech32) => super::references::inline(Some(store), &bech32, false),
            Emoji { code, url } => super::emoji::inline(store, metadata.as_deref(), &code, &url),
            _ => json!({"k":"text","text":""}),
        })
        .collect::<Vec<_>>();
    result["about"] = json!(segments);
    result["banner"] = json!(meta.banner);
    result["website"] = json!(meta.website);
    result["lud16"] = json!(meta.lud16);
    super::counts::profile(&mut result, e, p);

    result["muted"] = json!(crate::engine::settings::list_has(
        store,
        &e.private_lists,
        account,
        10000,
        "p",
        p
    ));
    result["relays"] = json!(
        store
            .relay_list(p)
            .unwrap_or_default()
            .into_iter()
            .filter(|(_, _, w)| *w)
            .map(|(url, _, _)| url)
            .collect::<Vec<_>>()
    );
    if result["followed"] == true {
        result["petnamePeers"] = json!(
            crate::engine::petnames::names(store, account)
                .iter()
                .filter(|(key, _)| key.as_str() != p)
                .map(|(key, name)| {
                    let owner = store
                        .profile(key)
                        .and_then(|p| p.label().map(str::to_owned))
                        .unwrap_or_else(|| {
                            lava89_protocol::encode_npub(key).unwrap_or_else(|_| key.clone())
                        });
                    (name, owner)
                })
                .collect::<Vec<_>>()
        );
    }
    result["author"] = super::note::author(&a);
    result
}
