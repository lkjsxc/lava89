//! Inline scan: code spans, links, autolinks, escapes, entities, breaks and emphasis delimiter runs. Code spans
//! and brackets are paired in linear pre-passes; destination and autolink lookahead draws on one fuel budget,
//! so adversarial input degrades to literal text instead of quadratic work.
use super::emphasis::{Delim, Tok};
use super::text::{self, is_cjk};
use super::{Context, Inline};
use std::collections::HashMap;

pub(super) const MAX_URL: usize = 2048;

pub(super) fn parse(src: &str, cx: &Context) -> Vec<Inline> {
    let toks = Scan::new(src, false).run();
    text::finish(super::emphasis::resolve(toks), cx)
}

/// The text of a label or alt with its markup removed.
pub(super) fn plain(src: &str) -> String {
    text::plain(super::emphasis::resolve(Scan::new(src, true).run()))
}

pub(super) struct Scan {
    pub(super) chars: Vec<char>,
    pub(super) nested: bool,
    /// Opening backtick run start to the start of its closing run.
    pub(super) code: HashMap<usize, usize>,
    /// `[` to its `]`.
    pub(super) brackets: HashMap<usize, usize>,
    pub(super) fuel: usize,
    pub(super) toks: Vec<Tok>,
    pub(super) text: String,
}

fn run_len(chars: &[char], at: usize) -> usize {
    chars[at..].iter().take_while(|c| **c == chars[at]).count()
}

fn punct(c: char) -> bool {
    c.is_ascii_punctuation() || (!c.is_ascii() && !c.is_alphanumeric() && !c.is_whitespace())
}

impl Scan {
    pub(super) fn new(src: &str, nested: bool) -> Self {
        let chars: Vec<char> = src.chars().collect();
        let mut runs = Vec::new();
        let mut i = 0;
        while i < chars.len() {
            if chars[i] == '`' {
                let n = run_len(&chars, i);
                runs.push((i, n));
                i += n;
            } else {
                i += 1;
            }
        }
        let mut code = HashMap::new();
        let mut nearest: HashMap<usize, usize> = HashMap::new();
        for &(at, n) in runs.iter().rev() {
            if let Some(close) = nearest.insert(n, at) {
                code.insert(at, close);
            }
        }
        let mut scan = Scan {
            fuel: 8 * chars.len() + 4096,
            chars,
            nested,
            code,
            brackets: HashMap::new(),
            toks: Vec::new(),
            text: String::new(),
        };
        if !nested {
            scan.pair_brackets();
        }
        scan
    }

    /// Pairs brackets outside code spans and escapes, the way the main scan will see them.
    pub(super) fn pair_brackets(&mut self) {
        let mut stack = Vec::new();
        let mut i = 0;
        while i < self.chars.len() {
            match self.chars[i] {
                '\\' => i += 1,
                '`' => {
                    let n = run_len(&self.chars, i);
                    i = self.code.get(&i).map_or(i + n, |close| close + n) - 1;
                }
                '[' => stack.push(i),
                ']' => {
                    if let Some(open) = stack.pop() {
                        self.brackets.insert(open, i);
                    }
                }
                _ => {}
            }
            i += 1;
        }
    }

    pub(super) fn at(&self, i: usize) -> char {
        self.chars.get(i).copied().unwrap_or(' ')
    }

    pub(super) fn flush(&mut self) {
        if !self.text.is_empty() {
            self.toks.push(Tok::Text(std::mem::take(&mut self.text)));
        }
    }

    pub(super) fn run(mut self) -> Vec<Tok> {
        let mut i = 0;
        while i < self.chars.len() {
            let c = self.chars[i];
            i = match c {
                '\\' if self.at(i + 1) == '\n' => {
                    self.text.push('\n');
                    i + 2
                }
                '\\' if self.at(i + 1).is_ascii_punctuation() && i + 1 < self.chars.len() => {
                    self.text.push(self.chars[i + 1]);
                    i + 2
                }
                '\n' => self.newline(i),
                '`' => self.code_span(i),
                '*' | '_' | '~' => self.delim(i),
                '!' if !self.nested && self.at(i + 1) == '[' => {
                    self.link(i + 1, true).unwrap_or_else(|| {
                        self.text.push('!');
                        i + 1
                    })
                }
                '[' if !self.nested => self.link(i, false).unwrap_or_else(|| {
                    self.text.push('[');
                    i + 1
                }),
                '<' => self.angle(i),
                '&' => self.entity(i),
                'h' | 'H' | 'n' if i == 0 || !self.chars[i - 1].is_alphanumeric() => {
                    self.verbatim(i)
                }
                _ => {
                    self.text.push(c);
                    i + 1
                }
            };
        }
        self.flush();
        self.toks
    }

    pub(super) fn newline(&mut self, i: usize) -> usize {
        let spaces = self.chars[..i]
            .iter()
            .rev()
            .take_while(|c| **c == ' ')
            .count();
        let trimmed = self.text.trim_end_matches(' ').len();
        self.text.truncate(trimmed);
        if spaces >= 2 {
            self.text.push('\n');
            return i + 1;
        }
        let skip = |c: &&char| matches!(c, ' ' | '*' | '_' | '~' | '`');
        let before = self.chars[..i].iter().rev().take(8).find(|c| !skip(c));
        let after = self.chars[i + 1..].iter().take(8).find(|c| !skip(c));
        if !(before.is_some_and(|c| is_cjk(*c)) && after.is_some_and(|c| is_cjk(*c))) {
            self.text.push(' ');
        }
        i + 1
    }

    pub(super) fn code_span(&mut self, i: usize) -> usize {
        let n = run_len(&self.chars, i);
        let Some(&close) = self.code.get(&i) else {
            self.text.extend(std::iter::repeat_n('`', n));
            return i + n;
        };
        let body: String = self.chars[i + n..close]
            .iter()
            .map(|c| if *c == '\n' { ' ' } else { *c })
            .collect();
        let body = match body.strip_prefix(' ').and_then(|b| b.strip_suffix(' ')) {
            Some(inner) if !inner.trim().is_empty() => inner.to_owned(),
            _ => body,
        };
        self.flush();
        self.toks.push(Tok::Code(body));
        close + n
    }

    pub(super) fn delim(&mut self, i: usize) -> usize {
        let c = self.chars[i];
        let n = run_len(&self.chars, i);
        if c == '~' && n != 2 {
            self.text.extend(std::iter::repeat_n('~', n));
            return i + n;
        }
        let prev = if i == 0 { ' ' } else { self.chars[i - 1] };
        let next = self.at(i + n);
        let left = !next.is_whitespace() && (!punct(next) || prev.is_whitespace() || punct(prev));
        let right = !prev.is_whitespace() && (!punct(prev) || next.is_whitespace() || punct(next));
        let (open, close) = if c == '_' {
            (
                left && (!right || punct(prev)),
                right && (!left || punct(next)),
            )
        } else {
            (left, right)
        };
        self.flush();
        self.toks.push(Tok::Delim(Delim::new(c, n, open, close)));
        i + n
    }

    /// `[label](dest "title")`, or with `image` the `![alt](dest)` form; `None` leaves the bracket literal.
    pub(super) fn link(&mut self, open: usize, image: bool) -> Option<usize> {
        let close = *self.brackets.get(&open)?;
        if self.at(close + 1) != '(' {
            return None;
        }
        let (url, after) = self.destination(close + 2)?;
        let label: String = self.chars[open + 1..close].iter().collect();
        let label = plain(&label);
        self.flush();
        self.toks.push(text::link(&url, &label, image));
        Some(after)
    }
}
