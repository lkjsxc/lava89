//! Version 1. Fragments are Unicode scalar windows, not dictionary words.
use super::types::TermKind::{self, Hashtag, JapaneseFragment, Latin};
use lava89_protocol::NostrEvent;
use std::collections::BTreeSet;
use unicode_normalization::UnicodeNormalization;

pub(super) type Keys = BTreeSet<(TermKind, String)>;
pub(super) const CANDIDATES: usize = 200;

pub(super) fn normalize(value: &str) -> Option<String> {
    let mut s = String::new();
    for c in value.nfkc() {
        if s.len() + c.len_utf8() > 8192 {
            return None;
        }
        s.push(c);
    }
    let lower = s.to_lowercase();
    (lower.len() <= 8192).then_some(lower)
}

fn control(c: char) -> bool {
    c.is_control()
        || matches!(c, '\u{ad}' | '\u{61c}' | '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}')
}

// Discard the complete non-space span, even for malformed entities. No
// decoding or emitting partial keys from punctuation or mixed-width URIs.
fn excluded(span: &str) -> bool {
    const PREFIXES: [&str; 12] = [
        "http://",
        "https://",
        "ws://",
        "wss://",
        "nostr:",
        "npub1",
        "nprofile1",
        "note1",
        "nevent1",
        "naddr1",
        "nrelay1",
        "nsec1",
    ];
    let lower = span.to_ascii_lowercase();
    PREFIXES.iter().any(|p| lower.contains(p))
        || lower
            .split(|c: char| !c.is_ascii_hexdigit())
            .any(|s| s.len() >= 64)
}

fn latin(c: char) -> bool {
    c.is_alphabetic()
        && matches!(c, 'a'..='z' | '\u{c0}'..='\u{24f}' | '\u{1e00}'..='\u{1eff}' | '\u{ab30}'..='\u{ab6f}')
}
fn hira(c: char) -> bool {
    matches!(c, 'ぁ'..='ゖ' | 'ゝ'..='ゟ')
}
fn kata(c: char) -> bool {
    matches!(c, 'ァ'..='ヺ' | 'ー'..='ヿ' | 'ㇰ'..='ㇿ')
}
fn japanese(c: char) -> bool {
    hira(c) || kata(c) || matches!(c, '々' | '㐀'..='䶿' | '一'..='鿿' | '\u{20000}'..='\u{323af}')
}

#[derive(Default)]
struct Extract {
    keys: Keys,
    work: usize,
    limit: usize,
}
impl Extract {
    fn add(&mut self, kind: TermKind, key: String) -> Option<()> {
        if self.work == self.limit {
            return None;
        }
        self.work += 1;
        self.keys.insert((kind, key));
        let limit = if kind == Hashtag { 8 } else { 16 };
        if self.keys.len() > limit {
            self.keys.pop_last();
        }
        Some(())
    }

    fn japanese(&mut self, run: &[char]) -> Option<()> {
        if run.iter().copied().all(kata) && (2..=16).contains(&run.len()) {
            return self.add(JapaneseFragment, run.iter().collect());
        }
        for n in [2, 3] {
            for w in run.windows(n) {
                if w.iter().copied().all(hira)
                    && (n == 2
                        || matches!(
                            w,
                            ['で', 'す', 'が']
                                | ['し', 'ま', 'す']
                                | ['ま', 'し', 'た']
                                | ['こ', 'と', 'が']
                        ))
                {
                    continue;
                }
                self.add(JapaneseFragment, w.iter().collect())?;
            }
        }
        Some(())
    }

    fn text(&mut self, span: &str) -> Option<()> {
        let chars: Vec<char> = span.chars().collect();
        let mut i = 0;
        while i < chars.len() {
            let start = i;
            i += 1;
            if japanese(chars[start]) {
                while i < chars.len() && japanese(chars[i]) {
                    i += 1;
                }
                self.japanese(&chars[start..i])?;
            } else if latin(chars[start]) {
                while i < chars.len()
                    && (latin(chars[i])
                        || (matches!(chars[i], '\'' | '’')
                            && latin(chars[i - 1])
                            && chars.get(i + 1).copied().is_some_and(latin)))
                {
                    i += 1;
                }
                if (2..=32).contains(&(i - start)) {
                    let key: String = chars[start..i].iter().collect();
                    if key.len() <= 96
                        && !matches!(
                            key.as_str(),
                            "the" | "and" | "is" | "to" | "of" | "in" | "for" | "with"
                        )
                    {
                        self.add(Latin, key)?;
                    }
                }
            }
        }
        Some(())
    }
}

/// Reserve the key insertions, then use the remaining turn for extraction.
/// A note that did not fit gets one fresh turn before we can call it oversized.
pub(super) fn extract(event: &NostrEvent, work: &mut usize) -> Result<Option<Keys>, ()> {
    let limit = CANDIDATES.min(super::budget::OPS.saturating_sub(*work + 16));
    if limit == 0 {
        return Err(());
    }
    let mut out = Extract {
        limit,
        ..Default::default()
    };
    if collect(event, &mut out).is_none() {
        *work += limit;
        return if limit < CANDIDATES {
            Err(())
        } else {
            Ok(None)
        };
    }
    *work += out.work;
    Ok(Some(out.keys))
}

fn collect(event: &NostrEvent, out: &mut Extract) -> Option<()> {
    for tag in &event.tags {
        if !tag.first().is_some_and(|v| v == "t") {
            continue;
        }
        let Some(raw) = tag.get(1) else { continue };
        if excluded(raw) {
            continue;
        }
        let normalized = normalize(raw)?;
        let tag = normalized.trim();
        let key = tag.strip_prefix('#').unwrap_or(tag);
        if !key.is_empty()
            && key.len() <= 96
            && key.chars().count() <= 32
            && !key.chars().any(|c| c.is_whitespace() || control(c))
            && !excluded(key)
        {
            out.add(Hashtag, key.to_owned())?;
        }
    }
    let mut bytes = 0;
    for raw in event.content.split_whitespace() {
        if excluded(raw) {
            continue;
        }
        let normalized = normalize(raw)?;
        bytes += normalized.len();
        if bytes > 8192 {
            return None;
        }
        if !excluded(&normalized) {
            out.text(&normalized)?;
        }
    }
    Some(())
}
