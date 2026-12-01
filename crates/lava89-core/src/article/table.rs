//! GFM pipe tables: a header row, an alignment row with the same cell count, then body rows until a blank line
//! or another block. At most `MAX_COLUMNS` columns; each body row counts toward `MAX_BLOCKS`.
use super::blocks::Parser;
use super::lines::{blank, indent, starts_block};
use super::{Align, Block, MAX_BLOCKS, MAX_COLUMNS};

/// Splits on `|` not escaped by a backslash; one leading and one trailing pipe are optional.
fn cells(line: &str) -> Vec<String> {
    let line = line.trim();
    let line = line.strip_prefix('|').unwrap_or(line);
    let line = match line.strip_suffix('|') {
        Some(body) if !body.ends_with('\\') => body,
        _ => line,
    };
    let mut out = vec![String::new()];
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '\\' if chars.peek() == Some(&'|') => {
                chars.next();
                if let Some(cell) = out.last_mut() {
                    cell.push('|');
                }
            }
            '|' => out.push(String::new()),
            _ => {
                if let Some(cell) = out.last_mut() {
                    cell.push(c);
                }
            }
        }
    }
    out.into_iter().map(|cell| cell.trim().to_owned()).collect()
}

fn alignment(line: &str) -> Option<Vec<Option<Align>>> {
    if !line.contains('|') && !line.contains('-') {
        return None;
    }
    cells(line)
        .iter()
        .map(|cell| {
            let left = cell.starts_with(':');
            let right = cell.ends_with(':') && cell.len() > 1;
            let dashes = cell.trim_start_matches(':').trim_end_matches(':');
            if dashes.is_empty() || !dashes.chars().all(|c| c == '-') {
                return None;
            }
            Some(match (left, right) {
                (true, true) => Some(Align::Center),
                (true, false) => Some(Align::Left),
                (false, true) => Some(Align::Right),
                (false, false) => None,
            })
        })
        .collect()
}

impl Parser<'_> {
    pub(super) fn table(&mut self, lines: &[&str], i: usize) -> Option<(Block, usize)> {
        let head = lines[i];
        let delim = *lines.get(i + 1)?;
        if !head.contains('|') || indent(delim) >= 4 || !delim.contains('|') {
            return None;
        }
        let mut align = alignment(delim)?;
        let names = cells(head);
        if names.len() != align.len() {
            return None;
        }
        let columns = align.len().min(MAX_COLUMNS);
        align.truncate(columns);
        let row = |parser: &Self, line: &str| {
            let mut found = cells(line);
            found.resize(columns, String::new());
            found
                .iter()
                .map(|cell| parser.inline(cell))
                .collect::<Vec<_>>()
        };
        let head = row(self, head);
        let mut rows = Vec::new();
        let mut j = i + 2;
        while j < lines.len() && !blank(lines[j]) && !starts_block(lines[j]) {
            if self.count + 1 < MAX_BLOCKS {
                self.count += 1;
                rows.push(row(self, lines[j]));
            }
            j += 1;
        }
        Some((Block::Table { align, head, rows }, j))
    }
}
