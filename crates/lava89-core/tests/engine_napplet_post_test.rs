mod engine_acts_support;
use engine_acts_support::*;
use lava89_core::engine::Engine;
use lava89_protocol::NostrEvent;

fn manifest(at: u64, kind: u64, extra: Vec<Vec<String>>) -> Test<NostrEvent> {
    let mut tags = vec![vec!["x".into(), "a".repeat(64)]];
    if kind == 35129 {
        tags.push(vec!["d".into(), "tool".into()]);
    }
    tags.extend(extra);
    event(2, at, kind, &format!("revision {at}"), tags)
}

#[test]
fn exact_revisions_and_coordinate_reactions() -> Test {
    for kind in [15129, 35129] {
        let mut engine = Engine::new();
        let old = manifest(10, kind, vec![])?;
        let new = manifest(20, kind, vec![])?;
        let older = manifest(5, kind, vec![])?;
        let d = if kind == 35129 { "tool" } else { "" };
        let coordinate = format!("{kind}:{}:{d}", old.pubkey);
        let reaction = event(
            3,
            30,
            7,
            "+",
            vec![
                vec!["a".into(), coordinate.clone()],
                vec!["e".into(), old.id.clone()],
                vec!["k".into(), kind.to_string()],
            ],
        )?;
        let legacy = act(4, 31, 7, "+", &older)?;
        let wrong = event(
            5,
            32,
            7,
            "+",
            vec![
                vec!["a".into(), coordinate],
                vec!["e".into(), "b".repeat(64)],
                vec!["k".into(), "1".into()],
            ],
        )?;
        put(
            &mut engine,
            &[&old, &new, &older, &reaction, &legacy, &wrong],
        );
        for item in [&old, &new, &older] {
            assert_eq!(
                engine
                    .store
                    .get(&item.id)
                    .ok_or("missing manifest revision")?
                    .id,
                item.id
            );
            let found = engine.store.reactions(&item.id);
            assert_eq!(found.len(), 2);
            assert!(found.iter().any(|r| r.id == reaction.id));
            assert!(found.iter().any(|r| r.id == legacy.id));
        }
        let deletion = act(2, 40, 5, "", &old)?;
        put(&mut engine, &[&deletion]);
        assert!(engine.store.get(&old.id).is_none());
        assert!(engine.store.get(&new.id).is_some());
    }
    Ok(())
}

#[test]
fn historical_window_is_bounded() -> Test {
    let mut engine = Engine::new();
    let first = manifest(1, 35129, vec![])?;
    put(&mut engine, &[&first]);
    for at in 2..=35 {
        let revision = manifest(at, 35129, vec![])?;
        put(&mut engine, &[&revision]);
        assert!(engine.store.get(&revision.id).is_some());
    }
    assert!(engine.store.get(&first.id).is_none());
    Ok(())
}
