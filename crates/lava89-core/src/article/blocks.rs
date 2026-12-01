//! Line-level structure: paragraphs, headings, fences, indented code, rules and media lines. Each line is
//! visited once per container level, and container levels are capped, so the pass stays linear.
use super::lines::{atx, blank, fence, indent, lang, media_line, setext, strip, thematic};
use super::{Block, Context, MAX_BLOCKS, MAX_DEPTH, inline};

pub(super) struct Parser<'a> {
    pub cx: &'a Context<'a>,
    pub count: usize,
    pub top_lines: Vec<usize>,
}

impl Parser<'_> {
    pub(super) fn push(&mut self, out: &mut Vec<Block>, block: Block) {
        if self.count < MAX_BLOCKS {
            self.count += 1;
            out.push(block);
        }
    }

    pub(super) fn inline(&self, text: &str) -> Vec<super::Inline> {
        inline::parse(text, self.cx)
    }

    fn flush(&mut self, out: &mut Vec<Block>, para: &mut Vec<&str>, depth: usize, end: usize) {
        if para.is_empty() {
            return;
        }
        let start = end - para.len();
        let text = para.join("\n");
        para.clear();
        let inline = self.inline(text.trim_end());
        if !inline.is_empty() {
            let before = out.len();
            self.push(out, Block::Paragraph { inline });
            self.position(out, before, depth, start);
        }
    }

    fn position(&mut self, out: &[Block], before: usize, depth: usize, start: usize) {
        if depth == 0 && out.len() > before {
            self.top_lines.push(start + 1);
        }
    }

    pub(super) fn blocks(&mut self, lines: &[&str], depth: usize, in_list: bool) -> Vec<Block> {
        let mut out = Vec::new();
        let mut para: Vec<&str> = Vec::new();
        let mut i = 0;
        while i < lines.len() && self.count < MAX_BLOCKS {
            let line = lines[i];
            let rest = line.trim_start_matches(' ');
            if blank(line) {
                self.flush(&mut out, &mut para, depth, i);
                i += 1;
                continue;
            }
            if indent(line) >= 4 {
                if para.is_empty() && !in_list {
                    let start = i;
                    while i < lines.len() && (blank(lines[i]) || indent(lines[i]) >= 4) {
                        i += 1;
                    }
                    let mut end = i;
                    while end > start && blank(lines[end - 1]) {
                        end -= 1;
                    }
                    let body: Vec<&str> = lines[start..end].iter().map(|l| strip(l, 4)).collect();
                    let block = Block::Code {
                        lang: None,
                        text: body.join("\n"),
                    };
                    let before = out.len();
                    self.push(&mut out, block);
                    self.position(&out, before, depth, start);
                } else {
                    para.push(rest);
                    i += 1;
                }
                continue;
            }
            if !para.is_empty()
                && let Some(level) = setext(rest)
            {
                let start = i - para.len();
                let text = para.join("\n");
                para.clear();
                let inline = self.inline(text.trim());
                let before = out.len();
                self.push(&mut out, Block::Heading { level, inline });
                self.position(&out, before, depth, start);
                i += 1;
                continue;
            }
            if let Some((level, body)) = atx(rest) {
                self.flush(&mut out, &mut para, depth, i);
                let inline = self.inline(body);
                let before = out.len();
                self.push(&mut out, Block::Heading { level, inline });
                self.position(&out, before, depth, i);
                i += 1;
                continue;
            }
            if let Some((c, n, info)) = fence(rest) {
                self.flush(&mut out, &mut para, depth, i);
                let start = i;
                let open = indent(line);
                let mut body = Vec::new();
                i += 1;
                while i < lines.len() {
                    let r = lines[i].trim_start_matches(' ');
                    let run = r.chars().take_while(|x| *x == c).count();
                    i += 1;
                    if indent(lines[i - 1]) < 4 && run >= n && r[run..].trim().is_empty() {
                        break;
                    }
                    body.push(strip(lines[i - 1], open));
                }
                let block = Block::Code {
                    lang: lang(info),
                    text: body.join("\n"),
                };
                let before = out.len();
                self.push(&mut out, block);
                self.position(&out, before, depth, start);
                continue;
            }
            if thematic(rest) {
                self.flush(&mut out, &mut para, depth, i);
                let before = out.len();
                self.push(&mut out, Block::Rule);
                self.position(&out, before, depth, i);
                i += 1;
                continue;
            }
            if depth < MAX_DEPTH && rest.starts_with('>') {
                self.flush(&mut out, &mut para, depth, i);
                let before = out.len();
                let start = i;
                i = self.quote(lines, i, depth, &mut out);
                self.position(&out, before, depth, start);
                continue;
            }
            if depth < MAX_DEPTH
                && let Some(m) = super::lists::marker(rest)
                && (para.is_empty() || m.interrupts())
            {
                self.flush(&mut out, &mut para, depth, i);
                let before = out.len();
                let start = i;
                i = self.list(lines, i, depth, &mut out);
                self.position(&out, before, depth, start);
                continue;
            }
            if let Some((table, next)) = self.table(lines, i) {
                self.flush(&mut out, &mut para, depth, i);
                let before = out.len();
                self.push(&mut out, table);
                self.position(&out, before, depth, i);
                i = next;
                continue;
            }
            if let Some(media) = media_line(rest) {
                self.flush(&mut out, &mut para, depth, i);
                let before = out.len();
                self.push(&mut out, Block::Media { media });
                self.position(&out, before, depth, i);
                i += 1;
                continue;
            }
            para.push(rest);
            i += 1;
        }
        self.flush(&mut out, &mut para, depth, i);
        out
    }
}
