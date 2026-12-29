#![allow(clippy::unwrap_used)]
mod engine_search_support;
use engine_search_support::*;
use lava89_protocol::NostrEvent;
use serde_json::json;

const AT: u64 = 1_700_000_000;

fn tagged(author: u8, kind: u16, at: u64, text: &str, tags: &[&[&str]]) -> NostrEvent {
    let tags = tags
        .iter()
        .map(|tag| tag.iter().map(ToString::to_string).collect())
        .collect();
    event(author, kind, at, text, tags)
}

/// Carol, who wrote nothing herself, reposts Bob's #cat post, Alice's reply to it and Alice's article.
#[test]
fn an_exclusion_covers_the_note_a_repost_shows() {
    let post = tagged(2, 1, AT, "post", &[&["t", "Cat"], &["p", &pubkey(5)]]);
    let reply = tagged(3, 1, AT + 1, "reply", &[&["e", &post.id, "", "reply"]]);
    let article = tagged(3, 30023, AT + 2, "article", &[&["d", "one"]]);
    let shown = [&article, &reply, &post];
    let mut events: Vec<_> = shown.into_iter().cloned().collect();
    for (at, target) in [(AT + 3, &post), (AT + 4, &reply), (AT + 5, &article)] {
        events.push(tagged(4, 6, at, "", &[&["e", &target.id]]));
    }
    for (key, value, left_out) in [
        ("tag", "cat", Some(&post)),
        ("to", &*pubkey_name(5), Some(&post)),
        ("is", "reply", Some(&reply)),
        ("is", "article", Some(&article)),
        ("is", "repost", None),
    ] {
        let mut f = Fixture::new(events.clone());
        f.input(
            json!({"t":"open","sub":"s","query":{"source":"search","account":pubkey(1),
            "terms":[{"key":key,"values":[value],"not":true}]}}),
        );
        f.input(json!({"t":"window","sub":"s","anchor":"top","before":0,"after":10}));
        let mut rows = f.notes();
        rows.sort_unstable();
        let mut want: Vec<_> = shown
            .iter()
            .filter(|note| left_out.is_none_or(|out| out.id != note.id))
            .map(|note| note.id.as_str())
            .collect();
        want.sort_unstable();
        assert_eq!(rows, want, "-{key}:{value}");
    }
}

fn pubkey_name(author: u8) -> String {
    lava89_protocol::encode_npub(&pubkey(author)).unwrap()
}
