//! Bounded lookahead constructs of the inline scan: link destinations, autolinks, entities, bare addresses.
use super::inline::{MAX_URL, Scan};
use super::text;

impl Scan {
    pub(super) fn spend(&mut self) -> Option<()> {
        self.fuel = self.fuel.checked_sub(1)?;
        Some(())
    }

    pub(super) fn destination(&mut self, mut p: usize) -> Option<(String, usize)> {
        let ws = |c: char| c == ' ' || c == '\n';
        while p < self.chars.len() && ws(self.chars[p]) {
            self.spend()?;
            p += 1;
        }
        let start = p;
        let url: String;
        if self.at(p) == '<' {
            p += 1;
            while self.at(p) != '>' {
                self.spend()?;
                if p >= self.chars.len()
                    || matches!(self.chars[p], '<' | '\n')
                    || p - start > MAX_URL
                {
                    return None;
                }
                p += 1;
            }
            url = self.chars[start + 1..p].iter().collect();
            p += 1;
        } else {
            let mut depth = 0usize;
            while p < self.chars.len() && !ws(self.chars[p]) && p - start <= MAX_URL {
                self.spend()?;
                match self.chars[p] {
                    '(' => depth += 1,
                    ')' if depth == 0 => break,
                    ')' => depth -= 1,
                    c if c.is_control() => return None,
                    _ => {}
                }
                p += 1;
            }
            url = self.chars[start..p].iter().collect();
        }
        while p < self.chars.len() && ws(self.chars[p]) {
            self.spend()?;
            p += 1;
        }
        if let Some(end) = match self.at(p) {
            '"' => Some('"'),
            '\'' => Some('\''),
            '(' => Some(')'),
            _ => None,
        } {
            let from = p;
            p += 1;
            while self.at(p) != end {
                self.spend()?;
                if p >= self.chars.len() || p - from > MAX_URL {
                    return None;
                }
                p += 1;
            }
            p += 1;
            while p < self.chars.len() && ws(self.chars[p]) {
                self.spend()?;
                p += 1;
            }
        }
        (self.at(p) == ')' && p < self.chars.len()).then_some((url, p + 1))
    }

    /// `<scheme:...>` autolinks and `<br>`; any other `<` is literal text.
    pub(super) fn angle(&mut self, i: usize) -> usize {
        let head: String = self.chars[i..]
            .iter()
            .take(6)
            .collect::<String>()
            .to_ascii_lowercase();
        for br in ["<br />", "<br/>", "<br>"] {
            if head.starts_with(br) {
                self.text.push('\n');
                return i + br.len();
            }
        }
        let mut p = i + 1;
        while p < self.chars.len() && p - i <= MAX_URL && self.spend().is_some() {
            match self.chars[p] {
                '>' => {
                    let url: String = self.chars[i + 1..p].iter().collect();
                    if !self.nested && text::safe(&url) {
                        self.flush();
                        self.toks.push(text::link(&url, "", false));
                        return p + 1;
                    }
                    break;
                }
                c if c.is_whitespace() || c == '<' => break,
                _ => p += 1,
            }
        }
        self.text.push('<');
        i + 1
    }

    pub(super) fn entity(&mut self, i: usize) -> usize {
        let name: String = self.chars[i + 1..]
            .iter()
            .take(10)
            .take_while(|c| **c != ';')
            .collect();
        let decoded = if self.at(i + 1 + name.chars().count()) == ';' {
            text::entity(&name)
        } else {
            None
        };
        match decoded {
            Some(c) => {
                self.text.push(c);
                i + name.chars().count() + 2
            }
            None => {
                self.text.push('&');
                i + 1
            }
        }
    }

    /// Bare addresses pass through untouched, so markup characters inside a URL stay part of it.
    pub(super) fn verbatim(&mut self, i: usize) -> usize {
        let rest = &self.chars[i..];
        let starts =
            |p: &str| rest.len() > p.len() && rest.iter().zip(p.chars()).all(|(a, b)| *a == b);
        let web = ["https://", "http://"].iter().any(|prefix| {
            rest.len() > prefix.len()
                && rest
                    .iter()
                    .zip(prefix.chars())
                    .all(|(a, b)| a.eq_ignore_ascii_case(&b))
        });
        if !(web || starts("nostr:")) {
            self.text.push(self.chars[i]);
            return i + 1;
        }
        let mut end = rest
            .iter()
            .position(|c| !c.is_ascii_graphic() || matches!(c, '<' | '>' | '"' | '\''))
            .unwrap_or(rest.len());
        let has_open = rest[..end].contains(&'(');
        while end > 0 {
            let last = rest[end - 1];
            if matches!(
                last,
                '.' | ',' | ';' | ':' | '!' | '?' | '*' | '_' | '~' | '\\'
            ) || (last == ')' && !has_open)
            {
                end -= 1;
            } else {
                break;
            }
        }
        let end = end.max(1);
        self.text.extend(&rest[..end]);
        i + end
    }
}
