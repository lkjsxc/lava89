//! Line classification shared by the block and container passes.
use super::{MAX_DEPTH, Media};

/// Leading tabs become four spaces, so indentation is a count of spaces.
pub(super) fn expand_indent(line: &str) -> String {
    let body = line.trim_start_matches([' ', '\t']);
    let lead = &line[..line.len() - body.len()];
    if !lead.contains('\t') {
        return line.to_owned();
    }
    let mut out = String::with_capacity(line.len() + 8);
    for c in lead.chars() {
        out.push_str(if c == '\t' { "    " } else { " " });
    }
    out.push_str(body);
    out
}

pub(super) fn indent(line: &str) -> usize {
    line.len() - line.trim_start_matches(' ').len()
}

pub(super) fn blank(line: &str) -> bool {
    line.trim().is_empty()
}

/// Drops up to `cols` leading spaces.
pub(super) fn strip(line: &str, cols: usize) -> &str {
    &line[indent(line).min(cols)..]
}

pub(super) fn atx(rest: &str) -> Option<(u8, &str)> {
    let level = rest.bytes().take_while(|b| *b == b'#').count();
    let after = &rest[level..];
    if !(1..=6).contains(&level) || !(after.is_empty() || after.starts_with([' ', '\t'])) {
        return None;
    }
    let body = after.trim();
    let closed = body.trim_end_matches('#');
    let body = if closed.is_empty() || closed.ends_with([' ', '\t']) {
        closed.trim_end()
    } else {
        body
    };
    Some((level as u8, body))
}

pub(super) fn fence(rest: &str) -> Option<(char, usize, &str)> {
    let c = rest.chars().next().filter(|c| matches!(c, '`' | '~'))?;
    let n = rest.chars().take_while(|x| *x == c).count();
    let info = rest[n..].trim();
    (n >= 3 && !(c == '`' && info.contains('`'))).then_some((c, n, info))
}

pub(super) fn thematic(rest: &str) -> bool {
    let mut marker = None;
    let mut n = 0;
    for c in rest.chars() {
        match c {
            ' ' | '\t' => {}
            '-' | '*' | '_' if marker.is_none_or(|m| m == c) => {
                marker = Some(c);
                n += 1;
            }
            _ => return false,
        }
    }
    n >= 3
}

pub(super) fn setext(rest: &str) -> Option<u8> {
    let body = rest.trim_end();
    let c = body.chars().next()?;
    (matches!(c, '=' | '-') && body.chars().all(|x| x == c)).then_some(if c == '=' { 1 } else { 2 })
}

/// Lines that end a paragraph instead of continuing it lazily.
pub(super) fn starts_block(line: &str) -> bool {
    let rest = line.trim_start_matches(' ');
    blank(line)
        || indent(line) < 4
            && (atx(rest).is_some()
                || fence(rest).is_some()
                || thematic(rest)
                || rest.starts_with('>')
                || super::lists::marker(rest).is_some())
}

/// Whether a container's lines so far end in an open paragraph, the only block a lazy line may continue.
#[derive(Default)]
pub(super) struct Tail {
    pub open: bool,
    fence: Option<(char, usize)>,
}
impl Tail {
    pub(super) fn feed(&mut self, line: &str) {
        if let Some((c, n)) = self.fence {
            let body = line.trim_start_matches([' ', '>']);
            let run = body.chars().take_while(|x| *x == c).count();
            if run >= n && body[run..].trim().is_empty() {
                self.fence = None;
            }
            return;
        }
        let mut rest = line.trim_start_matches(' ');
        for _ in 0..MAX_DEPTH {
            let width = match super::lists::marker(rest) {
                Some(m) => m.width,
                None if rest.starts_with('>') => 1,
                None => break,
            };
            rest = rest.get(width..).unwrap_or("").trim_start_matches(' ');
        }
        self.fence = fence(rest).map(|(c, n, _)| (c, n));
        self.open = !blank(rest)
            && self.fence.is_none()
            && atx(rest).is_none()
            && !thematic(rest)
            && !(self.open && setext(rest).is_some());
    }
}

pub(super) fn lang(info: &str) -> Option<String> {
    let word = info.split_whitespace().next()?;
    (word.len() <= 32
        && word
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '+' | '-' | '.' | '#')))
    .then(|| word.to_owned())
}

/// A line that is only `![alt](url)` or only a bare picture, video or audio address.
pub(super) fn media_line(rest: &str) -> Option<Media> {
    let line = rest.trim_end();
    if let Some(inner) = line.strip_prefix("![").and_then(|s| s.strip_suffix(')')) {
        let (alt, dest) = inner.split_once("](")?;
        let mut parts = dest.split_whitespace();
        let url = parts.next()?;
        let url = url
            .strip_prefix('<')
            .and_then(|u| u.strip_suffix('>'))
            .unwrap_or(url);
        let title = parts.collect::<Vec<_>>().join(" ");
        let quoted = title.is_empty()
            || title.len() >= 2 && (title.starts_with('"') && title.ends_with('"'));
        let http = url.starts_with("https://") || url.starts_with("http://");
        if !quoted || !http || alt.contains(['[', ']']) || url.contains(['(', ')']) {
            return None;
        }
        let alt = super::inline::plain(alt);
        return Some(Media {
            kind: "image",
            url: url.to_owned(),
            alt: (!alt.is_empty()).then_some(alt),
        });
    }
    if line.contains(char::is_whitespace) || !line.starts_with("http") {
        return None;
    }
    let kind = match crate::content::media_kind(line) {
        crate::content::Segment::Image(_) => "image",
        crate::content::Segment::Video(_) => "video",
        crate::content::Segment::Audio(_) => "audio",
        _ => return None,
    };
    Some(Media {
        kind,
        url: line.to_owned(),
        alt: None,
    })
}
