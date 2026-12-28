//! NIP-23 Markdown to display blocks (docs/articles-engine.md). Deterministic and bounded: raw HTML is never
//! interpreted, only http, https, mailto and nostr: links survive, and nesting, blocks and columns are capped.
mod blocks;
mod emphasis;
mod inline;
mod lines;
mod links;
mod lists;
mod references;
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
        #[serde(skip)]
        bare: bool,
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
        #[serde(skip_serializing_if = "Option::is_none")]
        fallback: Option<crate::content::references::Fallback>,
        /// The author wrote the bare string: it is drawn as written and never becomes a card.
        #[serde(skip_serializing_if = "std::ops::Not::not")]
        written: bool,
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
    pub chars: u32,
    #[serde(skip)]
    pub top_lines: Vec<usize>,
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
    let mut parser = blocks::Parser {
        cx,
        count: 0,
        top_lines: Vec::new(),
    };
    let blocks = parser.blocks(&refs, 0, false);
    let mut chars = Characters::default();
    for block in &blocks {
        chars.block(block);
    }
    Parsed {
        chars: chars.0,
        top_lines: parser.top_lines,
        blocks,
    }
}

/// Count visible Unicode scalars, excluding whitespace, Markdown delimiters and destinations.
#[derive(Default)]
struct Characters(u32);
impl Characters {
    fn text(&mut self, text: &str) {
        self.0 += text.chars().filter(|c| !c.is_whitespace()).count() as u32;
    }
    fn inline(&mut self, parts: &[Inline]) {
        for part in parts {
            match part {
                Inline::Text { text, .. } => self.text(text),
                Inline::Link {
                    text,
                    url,
                    bare: false,
                } if text != url => self.text(text),
                Inline::Mention { name, .. } => self.text(name),
                Inline::Hashtag { tag } => self.text(tag),
                Inline::Ref {
                    text,
                    fallback: None,
                    ..
                } => self.text(text),
                Inline::Emoji { .. } => self.0 += 1,
                Inline::Link { .. } | Inline::Ref { .. } => {}
            }
        }
    }
    fn block(&mut self, block: &Block) {
        match block {
            Block::Heading { inline, .. } | Block::Paragraph { inline } => self.inline(inline),
            Block::Quote { blocks } => blocks.iter().for_each(|b| self.block(b)),
            Block::List { items, .. } => items.iter().flatten().for_each(|b| self.block(b)),
            Block::Code { text, .. } => self.text(text),
            Block::Table { head, rows, .. } => {
                head.iter().for_each(|cell| self.inline(cell));
                rows.iter().flatten().for_each(|cell| self.inline(cell));
            }
            Block::Media { .. } | Block::Rule => {}
        }
    }
}
