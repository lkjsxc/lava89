//! Bounded plain text and web links from calendar tags.

/// One paragraph: control characters and whitespace runs become one space.
pub fn plain(raw: &str, max: usize) -> Option<String> {
    let text = raw
        .split(|c: char| c.is_whitespace() || c.is_control())
        .filter(|w| !w.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    cut(&text, max)
}
/// Text with its line breaks: other control characters go, at most two blank lines in a row.
pub fn lines(raw: &str, max: usize) -> Option<String> {
    let mut out = String::new();
    let mut breaks = 0;
    for c in raw.trim().chars() {
        if c == '\n' {
            breaks += 1;
            if breaks <= 2 {
                out.push('\n');
            }
        } else if !c.is_control() {
            breaks = 0;
            out.push(c);
        }
    }
    cut(out.trim(), max)
}
fn cut(text: &str, max: usize) -> Option<String> {
    let mut chars = text.chars();
    let head: String = chars.by_ref().take(max).collect();
    (!head.is_empty()).then(|| {
        if chars.next().is_some() {
            format!("{}…", head.trim_end())
        } else {
            head
        }
    })
}

pub fn web_url(value: &str) -> Option<String> {
    let v = value.trim();
    let lower = v.to_ascii_lowercase();
    let ok = v.len() <= 1000
        && (lower.starts_with("https://") || lower.starts_with("http://"))
        && v.len() > lower.find("://")? + 3
        && !v.chars().any(|c| c.is_whitespace() || c.is_control());
    ok.then(|| v.to_owned())
}
