#![allow(clippy::expect_used)]
use lava89_core::article::{Context, parse};
use lava89_protocol::{AddressPointer, encode_naddr, encode_note, encode_npub};
use serde_json::{Value, json};
use std::time::{Duration, Instant};

const PK: &str = "79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798";

fn inline(markdown: &str) -> Value {
    let emoji = vec![("wave".to_owned(), "https://x.test/w.png".to_owned())];
    let name = |pubkey: &str| format!("name-{}", &pubkey[..4]);
    let cx = Context {
        emoji: &emoji,
        name: &name,
    };
    let blocks = serde_json::to_value(parse(markdown, &cx).blocks).expect("blocks");
    blocks[0]["inline"].clone()
}
/// An unresolved reference with no known author reads as its own short id (`note1abcdefgh…wxyz`), not a kind word.
fn short(bech32: &str) -> String {
    let chars: Vec<char> = bech32.chars().collect();
    let head: String = chars[..12].iter().collect();
    let tail: String = chars[chars.len() - 4..].iter().collect();
    format!("{head}…{tail}")
}
fn text(s: &str) -> Value {
    json!({"k":"text","text":s})
}

#[test]
fn emphasis_strong_both_strike_and_code() {
    assert_eq!(
        inline("a *em* __st__ ***both*** ~~gone~~ `*raw* <b>` ~one~"),
        json!([
            text("a "), {"k":"text","text":"em","mark":1}, text(" "),
            {"k":"text","text":"st","mark":2}, text(" "),
            {"k":"text","text":"both","mark":3}, text(" "),
            {"k":"text","text":"gone","strike":true}, text(" "),
            {"k":"text","text":"*raw* <b>","code":true}, text(" ~one~"),
        ])
    );
    assert_eq!(
        inline("snake_case_name and *unclosed"),
        json!([text("snake_case_name and *unclosed")])
    );
    assert_eq!(
        inline("これは**強調**です"),
        json!([text("これは"), {"k":"text","text":"強調","mark":2}, text("です")])
    );
}

#[test]
fn nested_emphasis_without_spaces_keeps_the_outer_pair() {
    assert_eq!(
        inline("**これは*重要*です**"),
        json!([
            {"k":"text","text":"これは","mark":2}, {"k":"text","text":"重要","mark":3},
            {"k":"text","text":"です","mark":2},
        ])
    );
    assert_eq!(
        inline("*全体を**強調**する*"),
        json!([
            {"k":"text","text":"全体を","mark":1}, {"k":"text","text":"強調","mark":3},
            {"k":"text","text":"する","mark":1},
        ])
    );
}

#[test]
fn links_keep_safe_schemes_only() {
    assert_eq!(
        inline(
            "[site](https://x.test/a_b \"t\") [mail](mailto:a@x.test) [bad](javascript:alert(1)) [d](data:text/html,x) [rel](/path) <https://x.test/auto> <javascript:x>"
        ),
        json!([
            {"k":"link","url":"https://x.test/a_b","text":"site"}, text(" "),
            {"k":"link","url":"mailto:a@x.test","text":"mail"}, text(" bad d rel "),
            {"k":"link","url":"https://x.test/auto","text":"x.test/auto"}, text(" <javascript:x>"),
        ])
    );
    assert_eq!(
        inline("see ![pic](https://x.test/p.png) and ![x](data:image/png;base64,AA)"),
        json!([text("see "), {"k":"link","url":"https://x.test/p.png","text":"pic"}, text(" and x")])
    );
    assert_eq!(
        inline("\\*not em\\* \\[x\\](y)"),
        json!([text("*not em* [x](y)")])
    );
}

#[test]
fn nostr_references_mentions_hashtags_and_emoji() {
    let npub = encode_npub(PK).expect("npub");
    let note = encode_note(&"ab".repeat(32)).expect("note");
    let naddr = encode_naddr(&AddressPointer {
        identifier: "post".into(),
        pubkey: PK.into(),
        kind: 30023,
        relays: None,
    })
    .expect("naddr");
    assert_eq!(
        inline(&format!(
            "[Al](nostr:{npub}) nostr:{npub} nostr:{note} nostr:{naddr} [read](nostr:{naddr}) #topic :wave:"
        )),
        json!([
            {"k":"mention","pubkey":PK,"name":"name-79be"}, text(" "),
            {"k":"mention","pubkey":PK,"name":"name-79be"}, text(" "),
            {"k":"ref","bech32":note,"text":short(&note),"fallback":{"kind":"note"}}, text(" "),
            {"k":"ref","bech32":naddr,"text":short(&naddr),"fallback":{"kind":"article"}}, text(" "),
            {"k":"ref","bech32":naddr,"text":"read"}, text(" "),
            {"k":"hashtag","tag":"topic"}, text(" "),
            {"k":"emoji","code":"wave","url":"https://x.test/w.png"},
        ])
    );
}

#[test]
fn bare_urls_keep_markup_characters() {
    assert_eq!(
        inline("go https://x.test/a_*b*_c. now **https://x.test/s**"),
        json!([
            text("go "), {"k":"link","url":"https://x.test/a_*b*_c","text":"x.test/a_*b*_c"},
            text(". now "), {"k":"link","url":"https://x.test/s","text":"x.test/s"},
        ])
    );
}

#[test]
fn pathological_inputs_stay_fast() {
    let cx = Context {
        emoji: &[],
        name: &|_: &str| String::new(),
    };
    for unit in [
        "*[", "[](", "**_", "`a``", "[a](<", "<a", "&#", "> - ", "~~*", "![[",
    ] {
        let input = unit.repeat(60_000 / unit.len());
        let started = Instant::now();
        let parsed = parse(&input, &cx);
        assert!(!parsed.blocks.is_empty(), "{unit}");
        assert!(
            started.elapsed() < Duration::from_secs(2),
            "{unit}: {:?}",
            started.elapsed()
        );
    }
    let nested = format!("{}x{}", "[".repeat(30_000), "](u)".repeat(30_000));
    let started = Instant::now();
    parse(&nested, &cx);
    assert!(started.elapsed() < Duration::from_secs(2));
}
