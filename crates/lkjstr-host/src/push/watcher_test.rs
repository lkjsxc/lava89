use super::*;
use crate::push::{
    config::Config,
    store::{Error, MAX_ACCOUNTS, MAX_DEVICES, Store, Subscription},
    webpush::Vapid,
};
use serde_json::json;

fn subscription(n: usize) -> Result<Subscription, serde_json::Error> {
    serde_json::from_value(json!({
        "endpoint": format!("http://127.0.0.1:1024/{n}"),
        "kinds": [1, 7, 1059],
        "keys": {
            "p256dh": concat!("BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcx",
                              "aOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4"),
            "auth": "BTBZMqHH6r4Tts7J_aSIgg",
        },
    }))
}

#[test]
fn bounds_devices_accounts_and_signatures_reuse() -> Result<(), Error> {
    let state = tempfile::tempdir().map_err(|_| Error::Storage)?;
    let store = Store::open(state.path()).map_err(|_| Error::Storage)?;
    let sub = |n| subscription(n).map_err(|_| Error::Invalid);
    for n in 0..MAX_DEVICES {
        store.enroll("one", sub(n)?, 1, true)?;
    }
    assert!(matches!(
        store.enroll("one", sub(10)?, 1, true),
        Err(Error::Devices)
    ));
    for n in 1..MAX_ACCOUNTS {
        store.enroll(&format!("{n}"), sub(1)?, 1, true)?;
    }
    assert!(matches!(
        store.enroll("overflow", sub(1)?, 1, true),
        Err(Error::Accounts)
    ));
    store.enroll("one", sub(0)?, 400, true)?;
    assert_eq!(store.devices()?[0].started, 1);
    store.remove("one", "http://127.0.0.1:1024/0")?;
    store.enroll("one", sub(10)?, 2, true)?;
    assert_eq!(store.devices()?.len(), MAX_ACCOUNTS + MAX_DEVICES - 1);

    store.authorize("a", 20, 20)?;
    assert!(matches!(store.authorize("a", 20, 20), Err(Error::Replay)));
    store.authorize("a", 81, 81)?;
    Ok(())
}

fn event(id: u64, author: &str, created_at: u64, kind: u64) -> NostrEvent {
    NostrEvent {
        id: format!("{id:064x}"),
        pubkey: author.into(),
        created_at,
        kind,
        tags: vec![vec!["p".into(), "reader".into()]],
        content: "Hello, reader".into(),
        sig: String::new(),
    }
}

#[test]
fn coalesces_per_kind_and_device_and_skips_self_mute_and_old() -> Result<(), Error> {
    let state = tempfile::tempdir().map_err(|_| Error::Storage)?;
    let store = Store::open(state.path()).map_err(|_| Error::Storage)?;
    for n in 0..2 {
        store.enroll(
            "reader",
            subscription(n).map_err(|_| Error::Invalid)?,
            15,
            true,
        )?;
    }
    let relay = "ws://127.0.0.1:1024/";
    let service = Service {
        upgrade: watch::channel(()).0,
        store,
        config: Config {
            bind: "127.0.0.1:0".parse().map_err(|_| Error::Invalid)?,
            origin: "http://127.0.0.1".into(),
            state: state.path().into(),
            relays: vec![relay.into()],
            fixture: true,
        },
        vapid: Vapid::load(state.path()).map_err(|_| Error::Storage)?,
        http: reqwest::Client::new(),
        sends: tokio::sync::Semaphore::new(16),
        relay_slots: Arc::new(tokio::sync::Semaphore::new(MAX_CONNECTIONS)),
    };
    let mut watcher = Watcher::default();
    watcher.reload(&service);
    let mut mute = event(3, "reader", 18, 10000);
    mute.tags = vec![vec!["p".into(), "muted".into()]];
    if let Some(account) = watcher.accounts.get_mut("reader") {
        account.mute = Some(mute);
    }
    for event in [
        event(5, "reader", 18, 1),
        event(6, "muted", 18, 1),
        event(7, "other", 14, 1),
        event(8, "other", 18, 1),
        event(8, "other", 18, 1),
        event(9, "other", 19, 1),
        event(10, "other", 19, 7),
        event(11, "sealed sender", 10, 1059),
        event(12, "sealed sender", 10, 1059),
    ] {
        watcher.admit(&service, event, relay.into(), 20);
    }
    let (out, mut received) = mpsc::channel(16);
    watcher.flush(&service, 49, &out);
    assert!(received.try_recv().is_err());
    watcher.flush(&service, 50, &out);
    let mut result = Vec::new();
    while let Ok((id, kind, payload)) = received.try_recv() {
        result.push((
            id,
            kind,
            serde_json::to_value(payload).map_err(|_| Error::Invalid)?,
        ));
    }
    assert_eq!(result.len(), 6);
    assert_eq!(result[0].2["body"], "Hello, reader\nand 1 more");
    assert_eq!(result[2].2["body"], "Hello, reader");
    assert_eq!(result[4].2["title"], "New message");
    assert_eq!(result[4].2["body"], "");
    assert_eq!(result[4].2["url"], "/messages");
    assert_eq!(result[5].2, result[4].2);
    watcher.admit(&service, event(8, "other", 18, 1), relay.into(), 55);
    assert!(watcher.buckets.is_empty());
    Ok(())
}
