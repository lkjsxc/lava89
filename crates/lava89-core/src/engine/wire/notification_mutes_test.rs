use super::*;
use crate::engine::{
    action_window::{Request, edit::Edit},
    wire::{Output, sound_arrival},
};

fn check_visible(e: &Engine, account: &str, ids: &[u64]) {
    let q = query_for(account);
    parity(e, &q, account, ids.len());
    let keys: Vec<_> = ids.iter().map(|id| format!("{id:064x}")).collect();
    let groups = index(&q, e, None);
    assert_eq!(groups.into_iter().map(|g| g.key).collect::<Vec<_>>(), keys);
    assert_eq!(
        notification_watermark(e, account).1,
        keys.into_iter().collect()
    );
}

#[test]
fn scans_isolate_mutes_and_track_cancellation() -> Result<(), Box<dyn std::error::Error>> {
    let mut e = Engine::new();
    let account = format!("{:064x}", 1);
    let other = format!("{:064x}", 2);
    e.discovery_accounts = vec![account.clone(), other.clone()];
    for (id, text) in [(10, "public"), (11, "private"), (12, "Live")] {
        let tags = vec![tag("p", &account), tag("p", &other)];
        e.store.insert(raw(id, 3, 1, 1, text, tags), None);
    }
    let mute = raw(20, 1, 2, 10000, "", vec![tag("word", "Public")]);
    e.private_lists
        .insert(mute.id.clone(), vec![tag("word", "Private")]);
    e.store.insert(mute, None);
    check_visible(&e, &account, &[12]);
    check_visible(&e, &other, &[12, 11, 10]);

    let request = Request {
        client: 1,
        req: "pending".into(),
    };
    let action = serde_json::from_value(json!({
        "a":"mute", "as":account, "target":{"k":"word","word":"Live"},
        "on":true, "visibility":"private"
    }))?;
    let edit = Edit::read(&action)?.ok_or("missing edit")?;
    e.preview_action_window(request.clone(), Some(edit));
    check_visible(&e, &account, &[]);
    check_visible(&e, &other, &[12, 11, 10]);
    let id = format!("{:064x}", 12);
    let Some(Output::LiveArrival(hint)) = sound_arrival::project(&e, &id) else {
        return Err("missing live arrival".into());
    };
    assert_eq!(hint["accounts"], json!([other]));

    e.preview_action_window(request, None);
    check_visible(&e, &account, &[12]);
    let Some(Output::LiveArrival(hint)) = sound_arrival::project(&e, &id) else {
        return Err("missing live arrival after cancel".into());
    };
    assert_eq!(hint["accounts"], json!([account, other]));

    // Decrypted tags from the old head must stay attached to its event ID.
    e.store.insert(raw(21, 1, 3, 10000, "", vec![]), None);
    check_visible(&e, &account, &[12, 11, 10]);
    Ok(())
}
