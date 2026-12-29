//! What a notification is about: a muted note stays quiet, and an edited article stays the article.
mod engine_acts_support;
use engine_acts_support::*;
use lava89_core::engine::{Engine, wire::Session, wire::unread_count};
use lava89_protocol::NostrEvent;
use serde_json::Value;

fn tag(parts: &[&str]) -> Vec<String> {
    parts.iter().map(|part| (*part).to_owned()).collect()
}

fn listed(account: &str, events: &[&NostrEvent]) -> Test<(Vec<Value>, usize)> {
    let mut engine = Engine::new();
    put(&mut engine, events);
    let mut session = Session::default();
    open(&mut session, &mut engine, "news", news(account), 0)?;
    let rows = rows(&output(&mut session, &mut engine)?);
    Ok((rows, unread_count(&engine, account)))
}

/// NIP-25 puts the author after the relay hint, where a reply has its marker.
#[test]
fn an_act_on_a_muted_note_is_not_news_with_or_without_the_author_hint() -> Test {
    let note = event(1, 10, 1, "loud note", vec![])?;
    let mutes = event(1, 20, 10000, "", vec![tag(&["e", &note.id])])?;
    let bare = tag(&["e", &note.id]);
    let hinted = tag(&["e", &note.id, RELAY, &note.pubkey]);
    for kind in [6, 7] {
        for target in [&bare, &hinted] {
            let tags = vec![target.clone(), tag(&["p", &note.pubkey])];
            let act = event(2, 30, kind, "", tags)?;
            let (rows, unread) = listed(&note.pubkey, &[&note, &act])?;
            assert_eq!((rows.len(), unread), (1, 1), "kind {kind} before the mute");
            let (rows, unread) = listed(&note.pubkey, &[&note, &act, &mutes])?;
            assert_eq!((rows.len(), unread), (0, 0), "kind {kind}, {target:?}");
        }
    }
    Ok(())
}

#[test]
fn a_comment_on_an_article_still_answers_it_after_an_edit() -> Test {
    let d = || tag(&["d", "post"]);
    let first = event(1, 10, 30023, "first text", vec![d()])?;
    let edited = event(1, 30, 30023, "second text", vec![d()])?;
    let address = format!("30023:{}:post", first.pubkey);
    let comment = event(
        2,
        20,
        1111,
        "good article",
        vec![
            tag(&["A", &address, RELAY]),
            tag(&["K", "30023"]),
            tag(&["P", &first.pubkey]),
            tag(&["a", &address, RELAY]),
            tag(&["e", &first.id, RELAY]),
            tag(&["k", "30023"]),
            tag(&["p", &first.pubkey]),
        ],
    )?;
    for articles in [vec![&first], vec![&first, &edited]] {
        let mut events = articles.clone();
        events.push(&comment);
        let (rows, _) = listed(&first.pubkey, &events)?;
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0]["type"], "reply", "{} revisions", articles.len());
        assert_eq!(rows[0]["reference"]["id"], articles[articles.len() - 1].id);
        assert_eq!(rows[0]["reference"]["state"], "ok");
    }
    Ok(())
}
