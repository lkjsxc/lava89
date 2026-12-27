use super::{Output, Session};
use crate::store::Store;
use lava89_protocol::{NostrEntity, NostrEvent, decode_nip19};

pub(super) fn share_event(event: &NostrEvent, store: &Store) -> Option<String> {
    if !crate::kinds::policy(event.kind).openable {
        return None;
    }
    super::generic_face::event_reference(event, Some(seen_relays(&event.id, store)))
}

pub(in crate::engine) fn seen_relays(id: &str, store: &Store) -> Vec<String> {
    store
        .seen_on(id)
        .into_iter()
        .filter_map(|url| crate::engine::settings::strict_relay(&url))
        .filter(|url| url.len() <= usize::from(u8::MAX))
        .take(3)
        .collect()
}

impl Session {
    pub fn check_link(req: String, route: &str, reference: &str) -> Output {
        let id = match (
            route,
            (route != "t").then(|| decode_nip19(reference)).flatten(),
        ) {
            ("t", _) => super::tab_links::check(reference),
            ("n", Some(NostrEntity::Note(id))) => Some(id),
            ("n", Some(NostrEntity::Nevent(pointer)))
                if pointer
                    .kind
                    .is_none_or(|kind| crate::kinds::policy(kind).openable) =>
            {
                Some(pointer.id)
            }
            ("p", Some(NostrEntity::Npub(pubkey))) => Some(pubkey),
            ("p", Some(NostrEntity::Nprofile(pointer))) => Some(pointer.pubkey),
            ("a", Some(NostrEntity::Naddr(pointer)))
                if pointer.kind == 0 && pointer.identifier.is_empty() =>
            {
                Some(format!("0:{}:", pointer.pubkey))
            }
            ("a", Some(NostrEntity::Naddr(pointer)))
                if crate::kinds::policy(pointer.kind).openable =>
            {
                let address = format!("{}:{}:{}", pointer.kind, pointer.pubkey, pointer.identifier);
                lava89_nips::address::Coordinate::parse(&address)
                    .ok()
                    .map(|_| address)
            }
            _ => None,
        };
        if id.is_none() {
            return Self::failure(req, "rejected");
        }
        Output::Result {
            req,
            ok: true,
            error: None,
            delivery: None,
            id,
            uploaded: None,
            key: None,
            encrypted_key: None,
            zap_intent: None,
            dm_draft: None,
            dm_draft_revision: None,
            dm_delivery: None,
            client_info: None,
            cancelled: None,
        }
    }
}
