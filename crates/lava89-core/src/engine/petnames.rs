//! Account-scoped NIP-02 labels; the original signed contact event is the only authority.
use crate::store::{Event, Store};
use lava89_protocol::{UnsignedNostrEvent, is_pubkey};
use std::collections::BTreeMap;

pub(super) fn names(
    store: &Store,
    account: Option<&str>,
) -> std::sync::Arc<BTreeMap<String, String>> {
    store.petnames(account)
}

pub(super) fn get(store: &Store, account: Option<&str>, key: &str) -> Option<String> {
    store.petnames(account).get(key).cloned()
}

pub(super) fn edit(
    store: &Store,
    event: &mut UnsignedNostrEvent,
    key: &str,
    name: &str,
) -> Result<Event, &'static str> {
    let name = name.trim();
    if !is_pubkey(key) || name.chars().count() > 64 {
        return Err("rejected");
    }
    let previous = store
        .replaceable(&event.pubkey, 3)
        .ok_or("list-not-loaded")?;
    event.kind = 3;
    event.tags.clone_from(&previous.tags);
    event.content.clone_from(&previous.content);
    let mut found = false;
    // Duplicate p tags are legal input. Keep their positions and hints, and make
    // the label consistent across occurrences rather than leave a hidden alias.
    for tag in &mut event.tags {
        if tag.first().is_some_and(|kind| kind == "p")
            && tag.get(1).is_some_and(|target| target == key)
        {
            found = true;
            if name.is_empty() {
                if tag.len() == 4 {
                    tag.pop();
                } else if tag.len() > 4 {
                    tag[3].clear();
                }
            } else {
                if tag.len() < 4 {
                    tag.resize(4, String::new());
                }
                tag[3] = name.into();
            }
        }
    }
    if !found {
        return Err("not-found");
    }
    Ok(previous)
}

pub(crate) fn author_for(
    store: &Store,
    pubkey: &str,
    account: Option<&str>,
) -> super::rows::Author {
    let mut author = super::rows::author(store, pubkey);
    if let Some(name) = get(store, account, pubkey) {
        author.profile_name = Some(std::mem::replace(&mut author.name, name.clone()));
        author.name_segments = vec![super::rows::NameSegment::Text { text: name }];
    }
    author
}

#[cfg(test)]
mod tests {
    use super::*;
    use lava89_protocol::NostrEvent;

    fn key(n: u64) -> String {
        format!("{n:064x}")
    }

    fn tag(values: &[&str]) -> Vec<String> {
        values.iter().map(|v| (*v).into()).collect()
    }

    fn unsigned(owner: &str) -> UnsignedNostrEvent {
        UnsignedNostrEvent {
            pubkey: owner.into(),
            created_at: 100,
            kind: 3,
            tags: vec![],
            content: String::new(),
        }
    }

    fn contact(owner: &str, id: u64, at: u64, tags: Vec<Vec<String>>) -> NostrEvent {
        NostrEvent {
            pubkey: owner.into(),
            created_at: at,
            kind: 3,
            id: key(id),
            tags,
            content: "opaque legacy contact data".into(),
            sig: "00".repeat(64),
        }
    }

    #[test]
    fn petnames_roundtrip_and_account_scope() -> Result<(), &'static str> {
        let (owner, other, alice, bob) = (key(1), key(2), key(3), key(4));
        let tags = vec![
            tag(&["p", &alice, "wss://one.example", "Old", "trailing"]),
            tag(&["x", "opaque", "fields"]),
            tag(&["p", &bob, "wss://two.example", "Buddy"]),
            tag(&["p", &alice, "wss://three.example"]),
        ];
        let mut store = Store::new(64);
        store.insert(contact(&owner, 11, 1, tags.clone()), None);
        store.insert(
            contact(&other, 12, 1, vec![tag(&["p", &alice, "", "Other"])]),
            None,
        );
        assert_eq!(get(&store, Some(&owner), &alice).as_deref(), Some("Old"));
        assert_eq!(get(&store, Some(&other), &alice).as_deref(), Some("Other"));
        assert!(get(&store, None, &alice).is_none());
        let mut draft = unsigned(&owner);
        let prev = edit(&store, &mut draft, &alice, "  Buddy  ")?;
        assert_eq!(draft.content, prev.content);
        assert_eq!(
            draft.tags[0],
            tag(&["p", &alice, "wss://one.example", "Buddy", "trailing"])
        );
        assert_eq!(draft.tags[1..3], tags[1..3]);
        assert_eq!(
            draft.tags[3],
            tag(&["p", &alice, "wss://three.example", "Buddy"])
        );
        store.insert(contact(&owner, 13, 2, draft.tags.clone()), None);
        assert_eq!(author_for(&store, &alice, Some(&owner)).name, "Buddy");
        assert_eq!(get(&store, Some(&owner), &bob).as_deref(), Some("Buddy"));
        assert_eq!(get(&store, Some(&other), &alice).as_deref(), Some("Other"));
        assert_eq!(
            edit(&store, &mut draft, &alice, &"a".repeat(65)).err(),
            Some("rejected")
        );
        assert_eq!(
            edit(&store, &mut draft, &key(9), "No").err(),
            Some("not-found")
        );
        edit(&store, &mut draft, &alice, "   ")?;
        assert_eq!(
            draft.tags[0],
            tag(&["p", &alice, "wss://one.example", "", "trailing"])
        );
        assert_eq!(draft.tags[3], tags[3]);
        store.insert(contact(&owner, 14, 3, draft.tags), None);
        assert!(get(&store, Some(&owner), &alice).is_none());
        assert!(
            author_for(&store, &alice, Some(&owner))
                .profile_name
                .is_none()
        );
        assert_eq!(get(&store, Some(&owner), &bob).as_deref(), Some("Buddy"));
        Ok(())
    }
}
