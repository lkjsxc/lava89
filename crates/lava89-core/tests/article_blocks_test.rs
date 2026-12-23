#![allow(clippy::expect_used)]
use lava89_core::article::{Context, MAX_BLOCKS, parse};
use serde_json::{Value, json};

pub fn blocks(markdown: &str) -> Value {
    let name = |pubkey: &str| format!("name-{}", &pubkey[..4]);
    let cx = Context {
        emoji: &[],
        name: &name,
    };
    serde_json::to_value(parse(markdown, &cx).blocks).expect("blocks")
}
fn text(s: &str) -> Value {
    json!({"k":"text","text":s})
}

#[test]
fn headings_atx_and_setext() {
    assert_eq!(
        blocks("# One #\n###### Six\n####### seven\nTwo\n===\nThree\n---"),
        json!([
            {"k":"heading","level":1,"inline":[text("One")]},
            {"k":"heading","level":6,"inline":[text("Six")]},
            {"k":"heading","level":1,"inline":[text("####### seven Two")]},
            {"k":"heading","level":2,"inline":[text("Three")]},
        ])
    );
}

#[test]
fn paragraphs_join_soft_breaks_and_keep_hard_breaks() {
    assert_eq!(
        blocks("one\ntwo  \nthree\\\nfour<br>five\n\nnext"),
        json!([
            {"k":"paragraph","inline":[text("one two\nthree\nfour\nfive")]},
            {"k":"paragraph","inline":[text("next")]},
        ])
    );
}

#[test]
fn cjk_lines_join_without_a_space() {
    assert_eq!(
        blocks("日本語の\n文章です\nand English\n次"),
        json!([{"k":"paragraph","inline":[text("日本語の文章です and English 次")]}])
    );
}

#[test]
fn quotes_nest_and_continue_lazily() {
    assert_eq!(
        blocks("> outer\nlazy\n> > inner"),
        json!([{"k":"quote","blocks":[
            {"k":"paragraph","inline":[text("outer lazy")]},
            {"k":"quote","blocks":[{"k":"paragraph","inline":[text("inner")]}]},
        ]}])
    );
}

#[test]
fn only_an_open_paragraph_continues_lazily() {
    let after = json!({"k":"paragraph","inline":[text("次の段落")]});
    for markdown in [
        "- 手順\n  ```\n  make\n  ```\n次の段落",
        "> ```\n> make\n> ```\n次の段落",
        "> - ```\n>   make\n>   ```\n次の段落",
        "> ## 見出し\n次の段落",
    ] {
        let got = blocks(markdown);
        assert_eq!(got.as_array().map(Vec::len), Some(2), "{markdown}");
        assert_eq!(got[1], after, "{markdown}");
    }
    assert_eq!(
        blocks("> ```\n> a\n> ```\n> 本文\n続き")[0]["blocks"][1],
        json!({"k":"paragraph","inline":[text("本文続き")]})
    );
}

#[test]
fn lists_ordered_nested_and_tasks() {
    assert_eq!(
        blocks("3. three\n4) other\n\n- [x] done\n- [ ] open\n- plain\n  - nested\n\n* star"),
        json!([
            {"k":"list","ordered":true,"start":3,"items":[[{"k":"paragraph","inline":[text("three")]}]]},
            {"k":"list","ordered":true,"start":4,"items":[[{"k":"paragraph","inline":[text("other")]}]]},
            {"k":"list","ordered":false,"checks":[true,false,null],"items":[
                [{"k":"paragraph","inline":[text("done")]}],
                [{"k":"paragraph","inline":[text("open")]}],
                [{"k":"paragraph","inline":[text("plain")]},
                 {"k":"list","ordered":false,"items":[[{"k":"paragraph","inline":[text("nested")]}]]}],
            ]},
            {"k":"list","ordered":false,"items":[[{"k":"paragraph","inline":[text("star")]}]]},
        ])
    );
}

#[test]
fn code_fences_indented_code_and_rules() {
    assert_eq!(
        blocks(
            "```rust title\nfn a() {}\n  *x*\n```\n~~~ bad<lang\n~~~\n\n    indented\n      more\n\n***\n___"
        ),
        json!([
            {"k":"code","lang":"rust","text":"fn a() {}\n  *x*"},
            {"k":"code","text":""},
            {"k":"code","text":"indented\n  more"},
            {"k":"rule"},
            {"k":"rule"},
        ])
    );
    assert_eq!(
        blocks("```\nnever closed\n# not heading"),
        json!([{"k":"code","text":"never closed\n# not heading"}])
    );
    // Inside a list, four more spaces stay paragraph text.
    assert_eq!(
        blocks("- a\n\n      b")[0]["items"][0][1],
        json!({"k":"paragraph","inline":[text("b")]})
    );
}

#[test]
fn tables_with_alignment_and_column_cap() {
    assert_eq!(
        blocks(
            "| a | b | c |\n|:--|:-:|--:|\n| 1 | **2** |\n| x \\| y | z | w | extra |\nafter\n\nnext"
        ),
        json!([
            {"k":"table","align":["left","center","right"],"head":[[text("a")],[text("b")],[text("c")]],
             "rows":[[[text("1")],[{"k":"text","text":"2","mark":2}],[]],
                     [[text("x | y")],[text("z")],[text("w")]],
                     [[text("after")],[],[]]]},
            {"k":"paragraph","inline":[text("next")]},
        ])
    );
    let wide = format!("{}\n{}", "|c".repeat(20), "|-".repeat(20));
    let table = blocks(&wide);
    assert_eq!(table[0]["align"].as_array().map(Vec::len), Some(16));
}

#[test]
fn media_lines_split_paragraphs() {
    assert_eq!(
        blocks(
            "before\n![a *cat*](https://x.test/c.png \"t\")\nhttps://x.test/v.mp4\nhttps://x.test/page\n![bad](javascript:alert(1))"
        ),
        json!([
            {"k":"paragraph","inline":[text("before")]},
            {"k":"media","media":{"type":"image","url":"https://x.test/c.png","alt":"a cat"}},
            {"k":"media","media":{"type":"video","url":"https://x.test/v.mp4"}},
            {"k":"paragraph","inline":[{"k":"link","url":"https://x.test/page","text":"x.test/page"},text(" bad")]},
        ])
    );
}

#[test]
fn raw_html_stays_literal_text() {
    assert_eq!(
        blocks("<script>alert(1)</script>\n<img src=x onerror=y>"),
        json!([{"k":"paragraph","inline":[text("<script>alert(1)</script> <img src=x onerror=y>")]}])
    );
    assert_eq!(
        blocks("&lt;b&gt; &amp; &#65;&#x42; &bogus; &#0;"),
        json!([{"k":"paragraph","inline":[text("<b> & AB &bogus; \u{fffd}")]}])
    );
}

#[test]
fn nesting_and_block_counts_are_capped() {
    let deep = blocks("> > > > > > deep");
    let mut node = &deep[0];
    for _ in 0..3 {
        node = &node["blocks"][0];
        assert_eq!(node["k"], "quote");
    }
    assert_eq!(
        node["blocks"][0],
        json!({"k":"paragraph","inline":[text("> > deep")]})
    );
    let many = "x\n\n".repeat(MAX_BLOCKS + 500);
    assert_eq!(blocks(&many).as_array().map(Vec::len), Some(MAX_BLOCKS));
}

#[test]
fn visible_characters_exclude_whitespace_marks_and_destinations() {
    let cx = Context {
        emoji: &[],
        name: &|_: &str| String::new(),
    };
    assert_eq!(parse("", &cx).chars, 0);
    assert_eq!(parse("Hello **world** 世界 😀", &cx).chars, 13);
    assert_eq!(
        parse("[read](https://example.com) https://example.com", &cx).chars,
        4
    );
    assert_eq!(parse("[example.com](https://example.com)", &cx).chars, 11);
    assert_eq!(parse("![alt](https://example.com/a.png)", &cx).chars, 0);
    assert_eq!(
        parse(
            "`x + 1`

```js
a = 2
```",
            &cx
        )
        .chars,
        6
    );
}
