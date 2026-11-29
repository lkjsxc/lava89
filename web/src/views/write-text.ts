// What the Write tab's formatting buttons and keys do to the text (docs/articles.md): plain edits on a value and a
// selection, so they can be tested without a page. Nothing here parses an article; it only writes Markdown marks.
export type Edit = { readonly value: string; readonly start: number; readonly end: number };

const lineStart = (value: string, at: number): number => value.lastIndexOf('\n', at - 1) + 1;
const lineEnd = (value: string, at: number): number => {
  const i = value.indexOf('\n', at);
  return i < 0 ? value.length : i;
};

/** Wraps the selection in `mark` (bold, italic, code), or takes it off when it is already there. An empty
 * selection gets the pair with the caret between. */
export function wrap(e: Edit, mark: string): Edit {
  const { value, start, end } = e;
  const n = mark.length;
  const inner = value.slice(start, end);
  if (inner.length >= 2 * n && inner.startsWith(mark) && inner.endsWith(mark))
    return {
      value: value.slice(0, start) + inner.slice(n, -n) + value.slice(end),
      start,
      end: end - 2 * n,
    };
  if (value.slice(start - n, start) === mark && value.slice(end, end + n) === mark)
    return {
      value: value.slice(0, start - n) + inner + value.slice(end + n),
      start: start - n,
      end: end - n,
    };
  return {
    value: `${value.slice(0, start)}${mark}${inner}${mark}${value.slice(end)}`,
    start: start + n,
    end: end + n,
  };
}

const PREFIX = /^(#{1,6} |> |[-*+] \[[ xX]\] |[-*+] |\d+[.)] )/;

/** Gives every line the selection touches the prefix (`## `, `> `, `- `, `1. `), or takes it off when every line
 * has it already. Numbered lists count up. Another block prefix on a line is replaced. */
export function prefixLines(e: Edit, prefix: string): Edit {
  const from = lineStart(e.value, e.start);
  const to = lineEnd(e.value, Math.max(e.start, e.end - (e.end > e.start ? 1 : 0)));
  const lines = e.value.slice(from, to).split('\n');
  const numbered = /^\d+\. $/.test(prefix);
  const want = (i: number): string => (numbered ? `${i + 1}. ` : prefix);
  const has = lines.every((line, i) =>
    numbered ? /^\d+[.)] /.test(line) : line.startsWith(want(i)),
  );
  const next = lines.map((line, i) => {
    const bare = line.replace(PREFIX, '');
    return has ? bare : `${want(i)}${bare}`;
  });
  const text = next.join('\n');
  const value = e.value.slice(0, from) + text + e.value.slice(to);
  if (lines.length === 1) {
    const shift = text.length - (to - from);
    const start = Math.max(from, e.start + shift);
    return { value, start, end: Math.max(start, e.end + shift) };
  }
  return { value, start: from, end: from + text.length };
}

/** Puts a block (a rule, a picture, a code fence) on lines of its own at the caret, with blank lines around it. */
export function insertBlock(e: Edit, block: string, caretInside?: number): Edit {
  const before = e.value.slice(0, e.start);
  const after = e.value.slice(e.end);
  const lead = !before || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
  const tail = !after || after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
  const at = before.length + lead.length;
  const caret = at + (caretInside ?? block.length);
  return { value: `${before}${lead}${block}${tail}${after}`, start: caret, end: caret };
}

/** A link around the selection; with an address already selected, it becomes the target. */
export function link(e: Edit, label: string, url = ''): Edit {
  const inner = e.value.slice(e.start, e.end);
  if (/^https?:\/\/\S+$/.test(inner)) {
    const text = `[${label}](${inner})`;
    const at = e.start + 1;
    return {
      value: e.value.slice(0, e.start) + text + e.value.slice(e.end),
      start: at,
      end: at + label.length,
    };
  }
  const shown = inner || label;
  const text = `[${shown}](${url})`;
  const value = e.value.slice(0, e.start) + text + e.value.slice(e.end);
  const at = e.start + shown.length + 3;
  return url || !inner
    ? { value, start: e.start + 1, end: e.start + 1 + shown.length }
    : { value, start: at, end: at };
}

/** Enter inside a list item: the next line continues the list (the next number, an open task); Enter on an
 * empty item ends the list instead. Undefined: Enter is an ordinary new line. */
export function enterInList(e: Edit): Edit | undefined {
  if (e.start !== e.end) return undefined;
  const from = lineStart(e.value, e.start);
  const line = e.value.slice(from, lineEnd(e.value, e.start));
  const m = /^(\s*)(> |[-*+] \[[ xX]\] |[-*+] |(\d+)([.)]) )/.exec(line);
  if (!m) return undefined;
  const marker = m[0];
  if (e.start - from < marker.length) return undefined;
  if (line.trim() === marker.trim()) {
    const value = e.value.slice(0, from) + e.value.slice(from + line.length);
    return { value, start: from, end: from };
  }
  const indent = m[1] ?? '';
  const next = m[3]
    ? `${indent}${Number(m[3]) + 1}${m[4]} `
    : `${indent}${(m[2] ?? '').replace(/\[[xX]\]/, '[ ]')}`;
  const value = `${e.value.slice(0, e.start)}\n${next}${e.value.slice(e.end)}`;
  const at = e.start + 1 + next.length;
  return { value, start: at, end: at };
}

/** Tab and Shift+Tab on list lines: two spaces in or out. Undefined outside a list (Tab leaves the field). */
export function indentList(e: Edit, out: boolean): Edit | undefined {
  const from = lineStart(e.value, e.start);
  const to = lineEnd(e.value, e.end);
  const lines = e.value.slice(from, to).split('\n');
  if (!lines.every((l) => /^\s*([-*+]|\d+[.)]) /.test(l))) return undefined;
  const next = lines.map((l) => (out ? l.replace(/^ {1,2}/, '') : `  ${l}`));
  const text = next.join('\n');
  const first = (next[0]?.length ?? 0) - (lines[0]?.length ?? 0);
  return {
    value: e.value.slice(0, from) + text + e.value.slice(to),
    start: Math.max(from, e.start + first),
    end: Math.max(from, e.end + text.length - (to - from)),
  };
}

/** Words for the count under the editor: Latin words, plus every CJK character as one. */
export function countWords(text: string): number {
  const cjk = text.match(/[぀-ヿ㐀-鿿豈-﫿가-힯]/g)?.length ?? 0;
  const latin = text
    .replace(/[぀-ヿ㐀-鿿豈-﫿가-힯]/g, ' ')
    .split(/\s+/)
    .filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  return cjk + latin;
}
