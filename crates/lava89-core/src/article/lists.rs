//! Containers: block quotes and lists. Each opens one nesting level; `MAX_DEPTH` levels at most.
use super::Block;
use super::blocks::Parser;
use super::lines::{Tail, blank, indent, starts_block, strip, thematic};

#[derive(Clone, Copy)]
pub(super) struct Marker {
    ordered: bool,
    /// Bullet character, or `.`/`)` after an ordered number.
    ch: char,
    start: u64,
    /// Marker plus the spaces before the item's content.
    pub(super) width: usize,
    empty: bool,
}
impl Marker {
    /// Only a non-empty bullet or a list starting at 1 may interrupt a paragraph.
    pub(super) fn interrupts(self) -> bool {
        !self.empty && (!self.ordered || self.start == 1)
    }
    fn same(self, other: Marker) -> bool {
        self.ordered == other.ordered && self.ch == other.ch
    }
}

pub(super) fn marker(rest: &str) -> Option<Marker> {
    let bytes = rest.as_bytes();
    let (ordered, ch, start, len) = match bytes.first()? {
        b'-' | b'*' | b'+' if !thematic(rest) => (false, bytes[0] as char, 0, 1),
        b'0'..=b'9' => {
            let digits = bytes.iter().take_while(|b| b.is_ascii_digit()).count();
            let delim = *bytes.get(digits)?;
            if digits > 9 || !matches!(delim, b'.' | b')') {
                return None;
            }
            let start = rest[..digits].parse().ok()?;
            (true, delim as char, start, digits + 1)
        }
        _ => return None,
    };
    let after = &rest[len..];
    if !(after.is_empty() || after.starts_with(' ')) {
        return None;
    }
    let spaces = indent(after);
    let empty = blank(after);
    let width = if empty || spaces > 4 {
        len + 1
    } else {
        len + spaces
    };
    Some(Marker {
        ordered,
        ch,
        start,
        width,
        empty,
    })
}

fn task(line: &str) -> Option<(bool, &str)> {
    let checked = match line.get(..3)? {
        "[ ]" => false,
        "[x]" | "[X]" => true,
        _ => return None,
    };
    let after = &line[3..];
    (after.is_empty() || after.starts_with(' ')).then(|| (checked, after.trim_start_matches(' ')))
}

impl Parser<'_> {
    /// Quote lines start with `>`; a lazy line continues the quote's open paragraph.
    pub(super) fn quote(
        &mut self,
        lines: &[&str],
        mut i: usize,
        depth: usize,
        out: &mut Vec<Block>,
    ) -> usize {
        let mut inner: Vec<&str> = Vec::new();
        let mut tail = Tail::default();
        while i < lines.len() {
            let line = lines[i];
            let rest = line.trim_start_matches(' ');
            if indent(line) < 4 && rest.starts_with('>') {
                let body = &rest[1..];
                let body = body.strip_prefix(' ').unwrap_or(body);
                tail.feed(body);
                inner.push(body);
            } else if tail.open && !starts_block(line) {
                inner.push(rest);
            } else {
                break;
            }
            i += 1;
        }
        let blocks = self.blocks(&inner, depth + 1, false);
        self.push(out, Block::Quote { blocks });
        i
    }

    pub(super) fn list(
        &mut self,
        lines: &[&str],
        mut i: usize,
        depth: usize,
        out: &mut Vec<Block>,
    ) -> usize {
        let rest = lines[i].trim_start_matches(' ');
        let Some(first) = marker(rest) else {
            return i + 1;
        };
        let mut current = first;
        let mut items = Vec::new();
        let mut checks = Vec::new();
        loop {
            let col = indent(lines[i]) + current.width;
            let head = lines[i].get(col..).unwrap_or("");
            let (check, head) = match task(head) {
                Some((checked, body)) => (Some(checked), body),
                None => (None, head),
            };
            let mut item: Vec<&str> = vec![head];
            let mut tail = Tail::default();
            tail.feed(head);
            let mut next = None;
            i += 1;
            while i < lines.len() {
                let line = lines[i];
                let rest = line.trim_start_matches(' ');
                if blank(line) {
                    tail.feed("");
                    item.push("");
                } else if indent(line) >= col {
                    let body = strip(line, col);
                    tail.feed(body);
                    item.push(body);
                } else if let Some(m) = marker(rest).filter(|m| m.same(first)) {
                    next = Some(m);
                    break;
                } else if tail.open && !starts_block(line) {
                    item.push(rest);
                } else {
                    break;
                }
                i += 1;
            }
            checks.push(check);
            items.push(self.blocks(&item, depth + 1, true));
            match next {
                Some(m) => current = m,
                None => break,
            }
        }
        let block = Block::List {
            ordered: first.ordered,
            start: (first.ordered && first.start != 1).then_some(first.start),
            checks: checks.iter().any(Option::is_some).then_some(checks),
            items,
        };
        self.push(out, block);
        i
    }
}
