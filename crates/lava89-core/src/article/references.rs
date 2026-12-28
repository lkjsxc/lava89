use super::{Block, Inline, Parsed};
use crate::{content::references, store::Store};

fn inline(parts: &mut [Inline], store: &Store) {
    for part in parts {
        if let Inline::Ref {
            bech32,
            text,
            fallback,
            ..
        } = part
            && fallback.is_some()
        {
            let label = references::label(Some(store), bech32, false);
            *text = label.text;
            *fallback = label.fallback;
        }
    }
}

fn blocks(list: &mut [Block], store: &Store) {
    for block in list {
        match block {
            Block::Heading { inline: parts, .. } | Block::Paragraph { inline: parts } => {
                inline(parts, store);
            }
            Block::Quote { blocks: children } => blocks(children, store),
            Block::List { items, .. } => {
                for item in items {
                    blocks(item, store);
                }
            }
            Block::Table { head, rows, .. } => {
                for cell in head.iter_mut().chain(rows.iter_mut().flatten()) {
                    inline(cell, store);
                }
            }
            Block::Code { .. } | Block::Media { .. } | Block::Rule => {}
        }
    }
}

impl Parsed {
    pub(crate) fn resolve_references(&mut self, store: &Store) {
        blocks(&mut self.blocks, store);
    }
}
