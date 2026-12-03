#![expect(
    clippy::unwrap_used,
    clippy::panic,
    reason = "invalid fixtures must fail these tests"
)]
use super::*;
use lava89_protocol::{EventTemplate, finalize_event, parse_secret_key_hex};

fn signed(seed: u64, at: u64, kind: u64, content: &str, tags: Vec<Vec<String>>) -> NostrEvent {
    finalize_event(
        &EventTemplate {
            pubkey: None,
            created_at: at,
            kind,
            content: content.into(),
            tags,
        },
        &parse_secret_key_hex(&format!("{seed:064x}")).unwrap(),
    )
    .unwrap()
}

#[test]
fn napplet_reaction_round_trips_revision_keys_and_deletes_only_own() {
    let mut engine = Engine::new();
    let mut reactions = Vec::new();
    for (kind, at) in [(35129, 10), (35129, 20), (15129, 30), (5129, 40)] {
        let mut tags = vec![vec!["x".into(), "a".repeat(64)]];
        let d = if kind == 35129 { "test:tool" } else { "" };
        if kind == 35129 {
            tags.push(vec!["d".into(), d.into()]);
        }
        let manifest = signed(6, at, kind, "Fixture", tags);
        let key = if kind == 5129 {
            manifest.id.clone()
        } else {
            format!("{kind}:{}:{d}", manifest.pubkey)
        };
        let target = NappletTarget {
            id: manifest.id.clone(),
            author: manifest.pubkey.clone(),
            kind,
            address: (kind != 5129).then(|| key.clone()),
            proof: Some(json!(manifest)),
        };
        let Action::Publish {
            tags,
            content,
            kind: publication,
            ..
        } = publish(
            &engine,
            target,
            ":wave:".into(),
            Some("https://example.com/wave.png".into()),
            None,
        )
        .unwrap()
        else {
            panic!("expected publication")
        };
        assert_eq!(publication, "applet:7");
        assert!(tags.contains(&vec!["e".into(), manifest.id.clone()]));
        assert!(tags.contains(&vec!["p".into(), manifest.pubkey.clone()]));
        assert!(tags.contains(&vec!["k".into(), kind.to_string()]));
        let act = signed(7, at + 1, 7, &content, tags);
        engine.store.insert(manifest, None);
        engine.store.insert(act.clone(), None);
        assert_eq!(row(&engine, &act).unwrap()["key"], key);
        assert_eq!(
            row(&engine, &act).unwrap()["url"],
            "https://example.com/wave.png"
        );
        reactions.push(act);
    }
    assert_eq!(
        row(&engine, &reactions[0]).unwrap()["key"],
        row(&engine, &reactions[1]).unwrap()["key"]
    );
    let ids = reactions[..2]
        .iter()
        .map(|r| r.id.clone())
        .collect::<Vec<_>>();
    assert!(remove(&engine, "not-the-author", ids.clone()).is_err());
    let Action::Publish {
        kind, target, tags, ..
    } = remove(&engine, &reactions[0].pubkey, ids.clone()).unwrap()
    else {
        panic!("expected deletion")
    };
    assert_eq!(kind, "delete");
    assert!(ids.contains(&target.unwrap()));
    assert_eq!(tags.len(), 1);
}
