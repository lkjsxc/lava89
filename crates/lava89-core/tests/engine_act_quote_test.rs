mod engine_acts_support;
use engine_acts_support::*;
use lava89_core::engine::{Engine, protocol, wire::Session};
use serde_json::Value;

fn quoted(seed: u64, at: u64, text: &str, id: &str) -> Test<lava89_protocol::NostrEvent> {
    event(seed, at, 1, text, vec![vec!["q".into(), id.into()]])
}

fn key(target: &lava89_protocol::NostrEvent, kind: u64) -> String {
    if kind == 7 {
        format!("notification:reaction:{}:❤️", target.id)
    } else {
        format!("notification:repost:{}:", target.id)
    }
}

#[test]
fn direct_acts_reuse_first_timeline_quote_and_keep_their_target() -> Test {
    let root = event(3, 1, 1, "original", vec![])?;
    let deep = quoted(4, 2, "deeper", &root.id)?;
    let text = quoted(1, 3, "comment", &deep.id)?;
    let pure = quoted(
        1,
        4,
        &format!(
            "nostr:{}",
            lava89_protocol::encode_note(&root.id).map_err(|_| "fixture note encoding failed")?
        ),
        &root.id,
    )?;
    let cw = event(
        5,
        5,
        1,
        "covered",
        vec![vec!["content-warning".into(), "warning".into()]],
    )?;
    let cw_target = quoted(1, 6, "CW quote", &cw.id)?;
    let muted = event(6, 7, 1, "muted body", vec![])?;
    let muted_target = quoted(1, 8, "muted quote", &muted.id)?;
    let mute = event(
        1,
        9,
        10000,
        "",
        vec![vec!["p".into(), muted.pubkey.clone()]],
    )?;
    let mut e = Engine::new();
    put(
        &mut e,
        &[
            &root,
            &deep,
            &text,
            &pure,
            &cw,
            &cw_target,
            &muted,
            &muted_target,
            &mute,
        ],
    );
    for (i, target) in [&text, &pure, &cw_target, &muted_target]
        .into_iter()
        .enumerate()
    {
        for kind in [6, 7] {
            let a = act(
                2,
                20 + i as u64,
                kind,
                if kind == 7 { "+" } else { "" },
                target,
            )?;
            put(&mut e, &[&a]);
        }
    }
    let mut session = Session::default();
    open(&mut session, &mut e, "news", news(&text.pubkey), 0)?;
    let messages = output(&mut session, &mut e)?;
    for kind in [6, 7] {
        let target =
            |note| -> Test<Value> { Ok(row(&messages, &key(note, kind))?["target"].clone()) };
        let t = target(&text)?;
        assert_eq!(t["id"], text.id);
        assert_eq!(t["excerpt"], "comment");
        assert_eq!(t["quote"]["id"], deep.id);
        assert_eq!(t["quote"]["state"], "ok");
        assert_eq!(t["quote"]["nextId"], root.id);
        let full = row(&messages, &key(&text, kind))?;
        assert_eq!(full["source"]["id"], text.id);
        assert_eq!(full["source"]["quotes"][0], t["quote"]);
        if kind == 6 {
            assert!(full["source"].get("repostedBy").is_none());
            assert_eq!(full["source"]["counts"]["reposts"], 1);
            assert_eq!(full["acts"].as_array().map(Vec::len), Some(1));
        }
        assert_eq!(target(&pure)?["excerpt"], "");
        assert_eq!(target(&pure)?["quote"]["id"], root.id);
        assert_eq!(target(&cw_target)?["quote"]["cw"], "warning");
        assert_eq!(target(&muted_target)?["quote"]["state"], "muted");
        assert!(target(&muted_target)?["quote"].get("segments").is_none());
    }
    Ok(())
}

#[test]
fn delivered_quote_placeholder_settles_without_reopening_the_notification() -> Test {
    let original = event(3, 1, 1, "arrives later", vec![])?;
    let quote = quoted(1, 2, "target", &original.id)?;
    let reaction = act(2, 3, 7, "+", &quote)?;
    let mut e = Engine::new();
    put(&mut e, &[&quote, &reaction]);
    let mut session = Session::default();
    open(&mut session, &mut e, "news", news(&quote.pubkey), 0)?;
    let id = key(&quote, 7);
    let messages = output(&mut session, &mut e)?;
    assert_eq!(row(&messages, &id)?["target"]["quote"]["state"], "loading");
    put(&mut e, &[&original]);
    let messages = session
        .output(
            protocol::Output::Fresh {
                sub: "news".into(),
                count: 0,
                own_head: false,
            },
            &e,
        )
        .into_iter()
        .map(serde_json::to_value)
        .collect::<Result<Vec<_>, _>>()?;
    assert_eq!(row(&messages, &id)?["target"]["quote"]["state"], "ok");
    assert_eq!(row(&messages, &id)?["target"]["quote"]["id"], original.id);
    Ok(())
}
