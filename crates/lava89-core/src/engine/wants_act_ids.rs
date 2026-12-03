use super::engine;

pub(super) fn visible_act_ids(
    store: &crate::store::Store,
    visible: &[crate::store::Event],
) -> std::collections::BTreeSet<String> {
    let mut act_ids = std::collections::BTreeSet::new();
    for event in visible {
        if engine::acts::is_act(event.kind) {
            if matches!(event.kind, 6 | 7 | 16) {
                act_ids.insert(event.id.clone());
            }
            if let Some(first) = engine::acts::resolve(store, event).first
                && matches!(first.kind, 6 | 7 | 16)
            {
                act_ids.insert(first.id.clone());
            }
        } else {
            // Only bounded visible repost representatives; never expand their children.
            let mut reposts = engine::acts::reposts(store, &event.id).collect::<Vec<_>>();
            reposts.sort_by(|a, b| (b.created_at, &b.id).cmp(&(a.created_at, &a.id)));
            let mut actors = std::collections::BTreeSet::new();
            act_ids.extend(
                reposts
                    .into_iter()
                    .filter(|e| actors.insert(e.pubkey.clone()))
                    .take(3)
                    .map(|e| e.id.clone()),
            );
        }
        if act_ids.len() >= 120 {
            break;
        }
    }
    act_ids
}
