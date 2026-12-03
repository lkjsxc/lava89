use serde_json::{Value, json};

/// Covered rows retain their identity with no actionable or body data.
pub(super) fn covered(mut identity: Value, reason: crate::engine::visibility::Reason) -> Value {
    let pubkey = &identity["author"]["pubkey"];
    let minimal_author =
        json!({"pubkey":pubkey,"npub":identity["author"]["npub"],"name":pubkey,"verified":false});
    let mut value = json!({"kind":"note","key":identity["key"],"id":identity["id"],
        "bech32":"","author":minimal_author,"at":identity["at"],
        "segments":[],"media":[],"quotes":[],"reactions":[],
        "counts":{"replies":0,"reposts":0,"reactions":0,"zaps":0,"partial":false},
        "mine":{"reposted":false,"bookmarked":false,"own":false},
        "hidden":{"reason":reason,"revealable":reason.revealable()}});
    for field in ["thread", "readingAt", "eventKind"] {
        if let Some(old) = identity.get_mut(field) {
            value[field] = old.take();
        }
    }
    value
}
