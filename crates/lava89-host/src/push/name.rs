//! A person's name as a notification title says it. A name is relay text of any length; the title is one short line
//! that must still reach its verb ("… reacted to your note"). As in the interface's own sentences
//! (web/src/shared/names.ts, `sentenceName`) it is the part the writer set apart, on one line, cut to 28 columns.
//! Unlike there, no profile stands beside a title, so a name that fits whole is said whole: "Mina (parody)".

/// Columns for a name in a sentence: a Latin letter takes one, a kana, kanji or emoji two.
const ROOM: usize = 28;
/// Marks stacked on letters take no column, so the characters kept are bounded too.
const CHARS: usize = ROOM * 8;

/// Letters that draw nothing: white space, braille blank, Hangul fillers, zero width.
fn blank(c: char) -> bool {
    c.is_whitespace()
        || matches!(
            c,
            '\u{2800}'
                | '\u{3164}'
                | '\u{FFA0}'
                | '\u{115F}'
                | '\u{1160}'
                | '\u{200B}'
                | '\u{2060}'
        )
}

fn line_break(c: char) -> bool {
    matches!(
        c,
        '\n' | '\r' | '\u{B}' | '\u{C}' | '\u{85}' | '\u{2028}' | '\u{2029}'
    )
}

/// Control characters, and marks that would turn the direction of the words after the name.
fn dropped(c: char) -> bool {
    (c.is_control() && !c.is_whitespace())
        || matches!(c, '\u{200E}' | '\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}' | '\u{FEFF}')
}

/// What belongs to the character before it: joiners, variation selectors, skin tones, combining marks, tags.
fn joins(c: char) -> bool {
    matches!(c, '\u{200D}' | '\u{FE00}'..='\u{FE0F}' | '\u{1F3FB}'..='\u{1F3FF}' | '\u{300}'..='\u{36F}'
        | '\u{20D0}'..='\u{20FF}' | '\u{3099}' | '\u{309A}' | '\u{E0020}'..='\u{E007F}')
}

fn flag(c: char) -> bool {
    matches!(c, '\u{1F1E6}'..='\u{1F1FF}')
}

fn wide(c: char) -> bool {
    matches!(c, '\u{1100}'..='\u{115F}' | '\u{2600}'..='\u{27BF}' | '\u{2E80}'..='\u{A4CF}'
        | '\u{AC00}'..='\u{D7A3}' | '\u{F900}'..='\u{FAFF}' | '\u{FE30}'..='\u{FE6F}'
        | '\u{FF00}'..='\u{FF60}' | '\u{FFE0}'..='\u{FFE6}' | '\u{1F000}'..='\u{1FAFF}'
        | '\u{20000}'..='\u{3FFFD}')
}

/// The parts the writer set apart by a line break or by padding no name has inside it, each on one line.
fn parts(name: &str) -> Vec<String> {
    let mut parts = vec![String::new()];
    let (mut gap, mut broken, mut lone) = (0, false, ' ');
    for c in name.chars().filter(|c| !dropped(*c)) {
        if blank(c) {
            gap += 1;
            broken |= line_break(c);
            lone = if gap > 1 || c.is_control() { ' ' } else { c };
            continue;
        }
        if broken || gap >= 4 {
            parts.push(String::new());
        }
        if let Some(part) = parts.last_mut() {
            if gap > 0 && !part.is_empty() {
                part.push(lone);
            }
            part.push(c);
        }
        (gap, broken) = (0, false);
    }
    parts.retain(|part| part.chars().any(|c| !joins(c)));
    parts
}

/// `line` without the `:code:` of its custom emoji, a picture in the interface and noise in a title. One between two
/// letters is part of a word (`did:plc:abc`). None when no letter is left.
fn words(line: &str) -> Option<String> {
    let code = |s: &str| {
        !s.is_empty()
            && s.len() <= 64
            && s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
    };
    let letter = |c: Option<char>| c.is_some_and(char::is_alphanumeric);
    let mut out = String::new();
    let mut rest = line;
    while let Some(at) = rest.find(':') {
        let after = &rest[at + 1..];
        out.push_str(&rest[..at]);
        let end = after.find(':').filter(|&end| {
            code(&after[..end])
                && !(letter(out.chars().last()) && letter(after[end + 1..].chars().next()))
        });
        if let Some(end) = end {
            rest = &after[end + 1..];
        } else {
            out.push(':');
            rest = after;
        }
    }
    out.push_str(rest);
    if out.len() < line.len() {
        out = out.split_whitespace().collect::<Vec<_>>().join(" ");
    }
    out.chars().any(char::is_alphanumeric).then_some(out)
}

/// The start of `line` that fits, and whether anything was left out. A joined emoji or a flag is never cut in two.
fn cut(line: &str) -> (String, bool) {
    let chars: Vec<char> = line.chars().collect();
    let (mut at, mut used) = (0, 0);
    while at < chars.len() {
        let mut end = at + 1;
        if flag(chars[at]) && chars.get(end).is_some_and(|c| flag(*c)) {
            end += 1;
        }
        while let Some(&c) = chars.get(end) {
            if !joins(c) && chars[end - 1] != '\u{200D}' {
                break;
            }
            end += 1;
        }
        used += if wide(chars[at]) { 2 } else { 1 };
        if used > ROOM || end > CHARS {
            return (
                chars[..at].iter().collect::<String>().trim_end().into(),
                true,
            );
        }
        at = end;
    }
    (line.to_owned(), false)
}

/// The name for a title; empty when nothing in it would be drawn.
pub(super) fn title_name(name: &str) -> String {
    let parts = parts(name);
    let whole = parts.join(" ");
    let (mut said, short) = cut(&words(&whole).unwrap_or(whole));
    if !short {
        return said;
    }
    if let Some(own) = parts.iter().find_map(|part| words(part)) {
        said = cut(&own).0;
    }
    said.push('…');
    said
}

#[cfg(test)]
#[path = "name_test.rs"]
mod tests;
