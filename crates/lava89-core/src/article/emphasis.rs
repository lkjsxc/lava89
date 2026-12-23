//! Emphasis, strong and strike pairing over delimiter runs, after the CommonMark stack algorithm: matched
//! openers drop the runs between them, and a failed search raises that character's floor, so it stays linear.
use super::Inline;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Kind {
    Em,
    Strong,
    Strike,
}

pub(super) struct Delim {
    ch: char,
    count: usize,
    /// Run length as written, before any pairing.
    len: usize,
    open: bool,
    close: bool,
    opens: Vec<Kind>,
    closes: Vec<Kind>,
}
impl Delim {
    pub(super) fn new(ch: char, count: usize, open: bool, close: bool) -> Self {
        Delim {
            ch,
            count,
            len: count,
            open,
            close,
            opens: Vec::new(),
            closes: Vec::new(),
        }
    }
    /// CommonMark's multiple-of-three rule: `**` is not closed by a `*` that could also open, and vice versa.
    fn pairs(&self, open: bool, len: usize) -> bool {
        !(self.close || open) || !(self.len + len).is_multiple_of(3) || len.is_multiple_of(3)
    }
}

pub(super) enum Tok {
    Text(String),
    Code(String),
    Delim(Delim),
    Atom(Inline),
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(super) struct Style {
    pub mark: u8,
    pub code: bool,
    pub strike: bool,
}

pub(super) enum Piece {
    Styled(String, Style),
    Atom(Inline),
}

fn slot(ch: char) -> usize {
    match ch {
        '*' => 0,
        '_' => 1,
        _ => 2,
    }
}

fn delim(toks: &mut [Tok], at: usize) -> Option<&mut Delim> {
    match toks.get_mut(at) {
        Some(Tok::Delim(d)) => Some(d),
        _ => None,
    }
}

fn pair(toks: &mut [Tok]) {
    let mut stack: Vec<usize> = Vec::new();
    // By character, whether the closer can also open, and its length modulo three.
    let mut floor = [0usize; 18];
    for at in 0..toks.len() {
        let Some(closer) = delim(toks, at) else {
            continue;
        };
        let (ch, close, open, len) = (closer.ch, closer.close, closer.open, closer.len);
        let key = slot(ch) * 6 + usize::from(open) * 3 + len % 3;
        while close && delim(toks, at).is_some_and(|d| d.count > 0) {
            let base = floor[key].min(stack.len());
            let found = (base..stack.len()).rev().find(|p| {
                delim(toks, stack[*p])
                    .is_some_and(|d| d.ch == ch && d.count > 0 && d.pairs(open, len))
            });
            let Some(p) = found else {
                floor[key] = stack.len();
                break;
            };
            let opener = stack[p];
            let have = delim(toks, opener).map_or(0, |d| d.count);
            let need = delim(toks, at).map_or(0, |d| d.count);
            let (kind, n) = match ch {
                '~' => (Kind::Strike, 2),
                _ if have >= 2 && need >= 2 => (Kind::Strong, 2),
                _ => (Kind::Em, 1),
            };
            if let Some(d) = delim(toks, opener) {
                d.count -= n;
                d.opens.push(kind);
            }
            if let Some(d) = delim(toks, at) {
                d.count -= n;
                d.closes.push(kind);
            }
            stack.truncate(p + 1);
            if have == n {
                stack.pop();
            }
            for f in &mut floor {
                *f = (*f).min(stack.len());
            }
        }
        if delim(toks, at).is_some_and(|d| d.open && d.count > 0) {
            stack.push(at);
        }
    }
}

/// Flat styled pieces: unmatched delimiter characters stay literal text.
pub(super) fn resolve(mut toks: Vec<Tok>) -> Vec<Piece> {
    pair(&mut toks);
    let mut depth = [0usize; 3];
    let style = |depth: &[usize; 3], code: bool| Style {
        mark: u8::from(depth[0] > 0) | (u8::from(depth[1] > 0) << 1),
        code,
        strike: depth[2] > 0,
    };
    let index = |kind: Kind| match kind {
        Kind::Em => 0,
        Kind::Strong => 1,
        Kind::Strike => 2,
    };
    let mut out = Vec::new();
    for tok in toks {
        match tok {
            Tok::Text(text) => out.push(Piece::Styled(text, style(&depth, false))),
            Tok::Code(text) => out.push(Piece::Styled(text, style(&depth, true))),
            Tok::Atom(inline) => out.push(Piece::Atom(inline)),
            Tok::Delim(d) => {
                for kind in &d.closes {
                    depth[index(*kind)] = depth[index(*kind)].saturating_sub(1);
                }
                if d.count > 0 {
                    let literal: String = std::iter::repeat_n(d.ch, d.count).collect();
                    out.push(Piece::Styled(literal, style(&depth, false)));
                }
                for kind in d.opens.iter().rev() {
                    depth[index(*kind)] += 1;
                }
            }
        }
    }
    out
}
