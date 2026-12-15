//! Reader-local previews. These never replace the verified store records used for signing.
use std::collections::VecDeque;

use super::{
    Request,
    edit::{Change, Edit},
};
use crate::{
    engine::{Engine, mute_edit, settings::PrivateLists},
    store::Store,
};

#[derive(Default)]
pub(crate) struct Projections {
    // Ordered requests mirror the bounded action window; no signed event IDs or data are rewritten.
    entries: VecDeque<(Request, Edit)>,
}

impl Engine {
    pub fn preview_action_window(&mut self, request: Request, edit: Option<Edit>) {
        let entries = &mut self.store.action_windows.entries;
        entries.retain(|(old, _)| old != &request);
        if let Some(edit) = edit {
            entries.push_back((request, edit));
        }
        self.store.projection_barrier();
        self.invalidate();
        self.network.profiles_changed = true;
    }
}

impl Store {
    fn grace_edits<'a>(
        &'a self,
        account: &'a str,
        kind: u64,
    ) -> impl Iterator<Item = &'a Edit> + 'a {
        self.action_windows
            .entries
            .iter()
            .map(|(_, edit)| edit)
            .filter(move |edit| edit.account == account && edit.kind() == kind)
    }

    pub(crate) fn reader_follows(&self, account: &str) -> Option<std::sync::Arc<[String]>> {
        let mut edits = self.grace_edits(account, 3).peekable();
        let committed = self.follow_keys(account);
        if edits.peek().is_none() {
            return committed;
        }
        let mut follows = committed.as_deref().unwrap_or_default().to_vec();
        for edit in edits {
            match &edit.change {
                Change::Follow { pubkey, on: true } => {
                    if !follows.iter().any(|key| key == pubkey) {
                        follows.push(pubkey.clone());
                    }
                }
                Change::Follow { pubkey, on: false } => follows.retain(|key| key != pubkey),
                Change::FollowMany(selection) => {
                    for pubkey in &selection.pubkeys {
                        if !follows.iter().any(|key| key == pubkey) {
                            follows.push(pubkey.clone());
                        }
                    }
                }
                _ => {}
            }
        }
        Some(follows.into())
    }

    pub(crate) fn reader_mute_edits<'a>(
        &'a self,
        account: &'a str,
    ) -> impl Iterator<Item = &'a mute_edit::Edit> + 'a {
        self.grace_edits(account, 10000).filter_map(Edit::mute)
    }

    pub(crate) fn mute_previews<'a>(
        &'a self,
        account: &'a str,
    ) -> impl Iterator<Item = (&'a str, &'a str, bool)> + 'a {
        self.reader_mute_edits(account).map(|e| {
            let (key, value) = e.member();
            (key, value, e.on)
        })
    }

    pub(crate) fn reader_mute_member(&self, account: &str, key: &str, value: &str) -> Option<bool> {
        self.reader_mute_edits(account)
            .filter(|edit| edit.member() == (key, value))
            .last()
            .map(|edit| edit.on)
    }

    pub(crate) fn reader_mute_tags(
        &self,
        account: &str,
        private: &PrivateLists,
    ) -> (Vec<Vec<String>>, Vec<Vec<String>>) {
        let (public, hidden) = self.replaceable(account, 10000).map_or_else(
            || (vec![], vec![]),
            |event| {
                (
                    event.tags.clone(),
                    private.get(&event.id).cloned().unwrap_or_default(),
                )
            },
        );
        let edits: Vec<_> = self.reader_mute_edits(account).cloned().collect();
        if edits.is_empty() {
            return (public, hidden);
        }
        if let Ok(next) = mute_edit::edit(public.clone(), hidden.clone(), String::new(), &edits) {
            return (next.public, next.private);
        }
        (public, hidden)
    }

    pub(crate) fn reader_tag_visible(&self, account: &str, kind: u64, tag: &[&str]) -> bool {
        !self
            .grace_edits(account, kind)
            .any(|edit| edit.removes(tag))
    }

    pub(crate) fn reader_deleted(&self, account: &str, id: &str) -> bool {
        self.grace_edits(account, 5)
            .any(|edit| matches!(&edit.change, Change::Delete(target) if target == id))
    }
}

pub(crate) fn home_authors(
    store: &Store,
    query: &crate::engine::protocol::Query,
    local: bool,
    articles: bool,
) -> Vec<String> {
    use crate::engine::protocol::Source;
    let mine = query.source == Source::Home;
    let owner = if mine {
        query.account.as_deref()
    } else {
        query.target.as_deref()
    };
    let mut authors = owner
        .and_then(|owner| {
            if local && mine {
                store.reader_follows(owner).map(|keys| keys.to_vec())
            } else {
                store.follows(owner)
            }
        })
        .unwrap_or_default();
    if articles {
        authors.retain(|author| Some(author.as_str()) != owner);
    } else {
        authors.extend(owner.map(str::to_owned));
    }
    authors.sort();
    authors.dedup();
    if articles {
        authors.truncate(6000);
    }
    authors
}
