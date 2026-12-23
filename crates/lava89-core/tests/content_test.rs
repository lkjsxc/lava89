use lava89_core::content::{Segment, segments};
use lava89_protocol::{
    AddressPointer, EventPointer, ProfilePointer, encode_naddr, encode_nevent, encode_note,
    encode_nprofile, encode_npub,
};

#[test]
fn splits_links_media_tags_and_mentions() {
    let pubkey = "f".repeat(64);
    let npub = encode_npub(&pubkey).unwrap_or_default();
    let text = format!(
        "gm #nostr see https://x.org/a.png, and (https://x.org/page). hi nostr:{npub}! :wave:"
    );
    let emoji = vec![("wave".to_owned(), "https://e/w.png".to_owned())];
    let got = segments(&text, &emoji);
    assert_eq!(
        got,
        vec![
            Segment::Text("gm ".into()),
            Segment::Hashtag("nostr".into()),
            Segment::Text(" see ".into()),
            Segment::Image("https://x.org/a.png".into()),
            Segment::Text(", and (".into()),
            Segment::Link("https://x.org/page".into()),
            Segment::Text("). hi ".into()),
            Segment::Mention(pubkey),
            Segment::Text("! ".into()),
            Segment::Emoji {
                code: "wave".into(),
                url: "https://e/w.png".into()
            },
        ]
    );
}

#[test]
fn plain_text_and_mid_word_hash_stay_text() {
    assert_eq!(segments("a#b c", &[]), vec![Segment::Text("a#b c".into())]);
    assert_eq!(segments("", &[]), vec![]);
    let emoji = [("wave".into(), "https://e/w.png".into())];
    for plain in [
        "hello world",
        " \t\n",
        "界は文字です 👋\nnext line",
        "[words] (words)",
    ] {
        assert_eq!(segments(plain, &emoji), vec![Segment::Text(plain.into())]);
    }
    assert_eq!(
        segments("nostr:bogus", &[]),
        vec![Segment::Text("nostr:bogus".into())]
    );
}

#[test]
fn bare_web_urls_end_before_japanese_and_trailing_punctuation() {
    for (url, after) in [
        ("https://example.com/a", "の記事"),
        ("https://example.com/a", ")。"),
        ("https://example.com/a", "。"),
        ("https://example.com/a(b)", "の記事"),
        ("HTTP://x", "です"),
        ("https://example.com/a", "\u{7f}text"),
    ] {
        assert_eq!(
            segments(&format!("{url}{after}"), &[]),
            vec![Segment::Link(url.into()), Segment::Text(after.into())],
        );
    }
    assert_eq!(
        segments("#日本語", &[]),
        vec![Segment::Hashtag("日本語".into())]
    );
}

#[test]
fn enclosing_parenthesis_is_not_part_of_a_url_with_its_own_pair() {
    for (url, after) in [
        ("https://en.wikipedia.org/wiki/Rust_(film)", ")"),
        ("https://en.wikipedia.org/wiki/Rust_(film)", ")."),
        ("https://en.wikipedia.org/wiki/Rust_(film)", "."),
    ] {
        assert_eq!(
            segments(&format!("(see {url}{after}"), &[]),
            vec![
                Segment::Text("(see ".into()),
                Segment::Link(url.into()),
                Segment::Text(after.into()),
            ],
        );
    }
    assert_eq!(
        segments("(https://example.com/cat_(1).png)", &[]),
        vec![
            Segment::Text("(".into()),
            Segment::Image("https://example.com/cat_(1).png".into()),
            Segment::Text(")".into()),
        ],
    );
}

#[test]
fn hashtags_end_before_japanese_closing_punctuation() {
    for (tag, after) in [
        ("日本語", "。"),
        ("nostr", "、"),
        ("nostr", "！"),
        ("nostr", "」。"),
        ("ที่", "。"),
        ("हिन्दी", "!"),
        ("nostr", "❤\u{fe0f}"),
    ] {
        let text = format!("#{tag}{after}");
        assert_eq!(
            segments(&text, &[]),
            vec![Segment::Hashtag(tag.into()), Segment::Text(after.into())],
        );
        assert_eq!(
            lava89_protocol::content_derived_tags(&text, &[], &[]),
            vec![vec!["t".to_owned(), tag.to_owned()]],
        );
    }
    for plain in ["#", "#。", "#a/b。", "#\u{fe0f}\u{20e3}"] {
        assert_eq!(segments(plain, &[]), vec![Segment::Text(plain.into())]);
    }
}

#[test]
fn full_checksummed_web_path_segments_match_native_nostr_references()
-> Result<(), lava89_protocol::Nip19Error> {
    let key = "a".repeat(64);
    let id = "b".repeat(64);
    let npub = encode_npub(&key)?;
    let nprofile = encode_nprofile(&ProfilePointer {
        pubkey: key.clone(),
        relays: None,
    })?;
    let note = encode_note(&id)?;
    let nevent = encode_nevent(&EventPointer {
        id,
        relays: Some(vec!["wss://relay.example".into()]),
        author: None,
        kind: None,
    })?;
    let naddr = encode_naddr(&AddressPointer {
        pubkey: key,
        identifier: "entry".into(),
        kind: 30023,
        relays: None,
    })?;
    for (origin, entity, suffix) in [
        ("https://njump.me", &nevent, "?view=compact"),
        ("https://primal.net/p", &npub, "/"),
        ("https://primal.net/e", &note, "#section"),
        ("https://nostr.band/profile", &nprofile, "/notes"),
        ("https://habla.news/a", &naddr, ""),
    ] {
        let bare = segments(&format!("nostr:{entity}"), &[]);
        assert!(!matches!(bare.as_slice(), [Segment::Text(_)]));
        assert_eq!(segments(&format!("{origin}/{entity}{suffix}"), &[]), bare);
    }
    let last = if npub.ends_with('q') { 'p' } else { 'q' };
    let bad = format!("{}{last}", &npub[..npub.len() - 1]);
    for suffix in [
        format!("/{bad}"),
        format!("/pre-{npub}"),
        format!("/p/{npub}.html"),
        format!("/?p={npub}"),
        format!("/#{npub}"),
    ] {
        let url = format!("https://primal.net{suffix}");
        assert_eq!(segments(&url, &[]), vec![Segment::Link(url)]);
    }
    Ok(())
}

#[test]
fn noise_detection_targets_encoded_blobs_only() {
    let blob = "QUJD".repeat(60);
    assert!(lava89_core::content::looks_like_noise(&blob));
    assert!(!lava89_core::content::looks_like_noise(
        "a normal sentence with words"
    ));
    assert!(!lava89_core::content::looks_like_noise(
        "https://example.com/short"
    ));
}

#[test]
fn image_links_and_references_alone_are_posts_not_noise() -> Result<(), lava89_protocol::Nip19Error>
{
    let hash = "a1b2c3d4e5f60718293a4b5c6d7e8f90".repeat(4);
    let image = format!("https://image.example.net/{hash}/{hash}.jpg?w=1920&sig={hash}");
    let pointer = lava89_protocol::encode_nevent(&lava89_protocol::EventPointer {
        id: "ab".repeat(32),
        relays: Some(vec!["wss://relay.example.com".into(); 2]),
        author: Some("cd".repeat(32)),
        kind: Some(1),
    })?;
    let quote = format!("nostr:{pointer}");
    for post in [
        image.clone(),
        format!("{image}{image}"),
        format!("{image}\n"),
        quote,
    ] {
        assert!(post.len() >= 120);
        assert!(!lava89_core::content::looks_like_noise(&post), "{post}");
    }
    let blob = "QUJD".repeat(60);
    assert!(lava89_core::content::looks_like_noise(&format!(
        "{blob}https://example.com/a.png"
    )));
    Ok(())
}

#[test]
fn large_plain_and_failed_markup_spans_render_in_linear_time() {
    let start = std::time::Instant::now();
    for text in [
        "a".repeat(262_144),
        "nostr:".repeat(43_690),
        format!("https://x{}", ")".repeat(262_144)),
        "界".repeat(87_380),
    ] {
        let result = segments(&text, &[]);
        assert!(!result.is_empty());
        if !text.starts_with("https://") {
            assert_eq!(result, vec![Segment::Text(text)]);
        }
    }
    assert!(
        start.elapsed() < std::time::Duration::from_secs(5),
        "large spans must not rescan suffixes"
    );
}

#[test]
fn hashtags_without_spaces_link_as_they_are_tagged() {
    for (text, expected) in [
        ("#東京、#大阪 に行く", vec!["東京", "大阪"]),
        ("話題「#Nostr」です（#写真）", vec!["Nostr", "写真"]),
        ("日本#東京 https://example.test/a#b", vec![]),
    ] {
        let mut got = segments(text, &[]);
        got.retain(|part| matches!(part, Segment::Hashtag(_)));
        let tags = expected.iter().map(|&t| Segment::Hashtag(t.into()));
        assert_eq!(got, tags.collect::<Vec<_>>(), "{text}");
    }
}
