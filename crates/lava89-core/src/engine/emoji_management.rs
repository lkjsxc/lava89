//! Public list rows in list order, including references whose set has not arrived.
use super::{
    Entry, MAX_SETS, entries, label, reader_entries, reader_reference, references, selected,
};
use crate::store::Store;

pub(crate) struct Set {
    pub address: String,
    pub title: String,
    pub author: String,
    pub available: bool,
    pub count: usize,
    pub preview: Vec<Entry>,
}
pub(crate) fn management(store: &Store, account: Option<&str>) -> (Vec<Entry>, Vec<Set>) {
    let Some(list) = account.and_then(|account| store.replaceable(account, 10030)) else {
        return (vec![], vec![]);
    };
    let references: Vec<_> = references(&list)
        .into_iter()
        .filter(|r| reader_reference(store, &list.pubkey, &r.address.to_string()))
        .take(MAX_SETS)
        .collect();
    let selected = selected(store, &references);
    let sets = references
        .into_iter()
        .map(|reference| {
            let address = reference.address.to_string();
            let event = selected.get(&address);
            let title = event
                .map(|event| label(event, &reference.address.identifier))
                .unwrap_or_else(|| reference.address.identifier.clone());
            let mut preview = event
                .map(|event| entries(event, &title))
                .unwrap_or_default();
            let count = preview.len();
            preview.truncate(8);
            Set {
                address,
                title,
                author: reference.address.pubkey,
                available: event.is_some(),
                count,
                preview,
            }
        })
        .collect();
    (reader_entries(store, &list), sets)
}
