//! NIP-23 Markdown to display blocks (docs/articles-engine.md). Deterministic and bounded: raw HTML is never
//! interpreted, only http, https, mailto and nostr: links survive, and nesting, blocks and columns are capped.
mod blocks;
mod emphasis;
mod inline;
mod lines;
mod links;
mod lists;
mod table;
mod text;

use serde::Serialize;

/// Longer input is parsed up to this many bytes, cut on a character boundary.
pub const MAX_BYTES: usize = 65536;
/// Blocks (nested ones and table rows included) beyond this are dropped.
pub const MAX_BLOCKS: usize = 3000;
/// Quote and list nesting; deeper markers stay literal text.
pub const MAX_DEPTH: usize = 4;
pub const MAX_COLUMNS: usize = 16;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "k", rename_all = "camelCase")]
pub enum Inline {
    Text {
        text: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        mark: Option<u8>,
        #[serde(skip_serializing_if = "std::ops::Not::not")]
        code: bool,
        #[serde(skip_serializing_if = "std::ops::Not::not")]
        strike: bool,
    },
    Link {
        url: String,
        text: String,
    },
    Mention {
        pubkey: String,
        name: String,
    },
    Hashtag {
        tag: String,
    },
    Emoji {
        code: String,
        url: String,
    },
    Ref {
        bech32: String,
        text: String,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Align {
    Left,
    Center,
    Right,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Media {
    #[serde(rename = "type")]
    pub kind: &'static str,
    pub url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub alt: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "k", rename_all = "camelCase")]
pub enum Block {
    Heading {
        level: u8,
        inline: Vec<Inline>,
    },
    Paragraph {
        inline: Vec<Inline>,
    },
    Quote {
        blocks: Vec<Block>,
    },
    List {
        ordered: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        start: Option<u64>,
        #[serde(skip_serializing_if = "Option::is_none")]
        checks: Option<Vec<Option<bool>>>,
        items: Vec<Vec<Block>>,
    },
    Code {
        #[serde(skip_serializing_if = "Option::is_none")]
        lang: Option<String>,
        text: String,
    },
    Media {
        media: Media,
    },
    Rule,
    Table {
        align: Vec<Option<Align>>,
        head: Vec<Vec<Inline>>,
        rows: Vec<Vec<Vec<Inline>>>,
    },
}

/// What inline parsing needs from the event and the store.
pub struct Context<'a> {
    /// NIP-30 shortcode and URL pairs from the event's `emoji` tags.
    pub emoji: &'a [(String, String)],
    /// Display name of a mentioned pubkey.
    pub name: &'a dyn Fn(&str) -> String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Parsed {
    pub blocks: Vec<Block>,
    pub minutes: u32,
}

/// The longest prefix of `text` within `MAX_BYTES`, on a character boundary.
pub fn clip(text: &str) -> &str {
    let mut end = text.len().min(MAX_BYTES);
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    &text[..end]
}

pub fn parse(markdown: &str, cx: &Context) -> Parsed {
    let lines: Vec<String> = clip(markdown)
        .split('\n')
        .map(|line| lines::expand_indent(line.strip_suffix('\r').unwrap_or(line)))
        .collect();
    let refs: Vec<&str> = lines.iter().map(String::as_str).collect();
    let mut parser = blocks::Parser { cx, count: 0 };
    let blocks = parser.blocks(&refs, 0, false);
    let mut words = Words::default();
    for block in &blocks {
        words.block(block);
    }
    Parsed {
        minutes: words.minutes(),
        blocks,
    }
}

/// Reading time counts space-separated words at 230 a minute and CJK characters at 500 a minute. Code blocks
/// are scanned rather than read, so their words count half.
#[derive(Default)]
struct Words {
    latin: usize,
    cjk: usize,
    code: usize,
}
impl Words {
    fn text(&mut self, text: &str, code: bool) {
        for word in text.split_whitespace() {
            let cjk = word.chars().filter(|c| text::is_cjk(*c)).count();
            self.cjk += cjk;
            if word
                .chars()
                .any(|c| c.is_alphanumeric() && !text::is_cjk(c))
            {
                if code {
                    self.code += 1;
                } else {
                    self.latin += 1;
                }
            }
        }
    }
    fn inline(&mut self, parts: &[Inline]) {
        for part in parts {
            match part {
                Inline::Text { text, .. } | Inline::Link { text, .. } => self.text(text, false),
                Inline::Mention { name, .. } => self.text(name, false),
                Inline::Hashtag { .. } | Inline::Ref { .. } => self.latin += 1,
                Inline::Emoji { .. } => {}
            }
        }
    }
    fn block(&mut self, block: &Block) {
        match block {
            Block::Heading { inline, .. } | Block::Paragraph { inline } => self.inline(inline),
            Block::Quote { blocks } => blocks.iter().for_each(|b| self.block(b)),
            Block::List { items, .. } => items.iter().flatten().for_each(|b| self.block(b)),
            Block::Code { text, .. } => self.text(text, true),
            Block::Table { head, rows, .. } => {
                head.iter().for_each(|cell| self.inline(cell));
                rows.iter().flatten().for_each(|cell| self.inline(cell));
            }
            Block::Media { .. } | Block::Rule => {}
        }
    }
    fn minutes(&self) -> u32 {
        let minutes =
            self.latin as f64 / 230.0 + self.cjk as f64 / 500.0 + self.code as f64 / 460.0;
        (minutes.ceil() as u32).max(1)
    }
}
