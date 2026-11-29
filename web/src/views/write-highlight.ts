// Presentational, line-local Markdown colouring. The engine alone interprets the article.
import { h } from '../shared/h.ts';

type Piece = Node | string;
type Fence = string;
type Line = { text: string; before: Fence; after: Fence; node: HTMLElement };
const span = (cls: string, text: string): HTMLElement => h('span', { class: cls }, text);
const faint = (text: string): HTMLElement => span('wm-mark', text);

// Deliberately not a Markdown parser. Recognise the common spelling of marks, without changing text.
const INLINE =
  /(!?\[[^[\]\n]*\]\([^()\n]*\)|`+[^`\n]+`+|\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~|\*[^*\n]+\*|_[^_\n]+_|https?:\/\/[^\s<>]+|nostr:[a-z0-9]+|<\/?[a-zA-Z][^<>\n]*>|\||[*_`~]+)/g;

function inline(text: string): Piece[] {
  const parts: Piece[] = [];
  let at = 0;
  for (const m of text.matchAll(INLINE)) {
    const raw = m[0];
    const pos = m.index ?? 0;
    if (pos > at) parts.push(text.slice(at, pos));
    at = pos + raw.length;
    if (raw.startsWith('![')) parts.push(faint(raw));
    else if (raw.startsWith('[')) {
      const close = raw.indexOf('](');
      parts.push(faint('['), span('wm-link', raw.slice(1, close)), faint(raw.slice(close)));
    } else if (/^(https?:\/\/|nostr:)/.test(raw)) parts.push(span('wm-link', raw));
    else if (raw.startsWith('<') || raw === '|') parts.push(faint(raw));
    else {
      const mark = /^(\*\*|__|~~|`+|\*|_)/.exec(raw)?.[0] ?? raw;
      const content = raw.slice(mark.length, -mark.length);
      if (!content || !raw.endsWith(mark)) parts.push(faint(raw));
      else {
        const cls =
          mark === '**' || mark === '__'
            ? 'wm-strong'
            : mark === '~~'
              ? 'wm-strike'
              : mark.startsWith('`')
                ? 'wm-code'
                : '';
        parts.push(faint(mark), cls ? span(cls, content) : content, faint(mark));
      }
    }
  }
  if (at < text.length) parts.push(text.slice(at));
  return parts;
}

function draw(text: string, before: Fence): Line {
  let after = before;
  let cls = 'wsource-line';
  let parts: Piece[];
  const fence = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(text);
  if (before) {
    cls += ' wm-fence';
    if (
      fence &&
      fence[1]?.[0] === before[0] &&
      (fence[1]?.length ?? 0) >= before.length &&
      !fence[2]?.trim()
    ) {
      after = '';
      parts = [faint(text)];
    } else parts = [text];
  } else if (fence?.[1]) {
    after = fence[1];
    cls += ' wm-fence';
    parts = [faint(text)];
  } else if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(text)) parts = [faint(text)];
  else {
    const heading = /^\s*#{1,6}(?:\s+|$)/.exec(text);
    const quote = /^\s*(?:>\s*)+/.exec(text);
    const list = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\](?:\s+|$))?/.exec(text);
    const prefix = heading ?? quote ?? list;
    if (heading) cls += ' wm-heading wm-strong';
    if (quote) cls += ' wm-quote';
    parts = prefix
      ? [span(list ? 'wm-list' : 'wm-mark', prefix[0]), ...inline(text.slice(prefix[0].length))]
      : inline(text);
  }
  return { text, before, after, node: h('div', { class: cls }, parts) };
}

export function createHighlight(area: HTMLTextAreaElement) {
  const layer = h('div', { class: 'wsource', 'aria-hidden': 'true' });
  const el = h('div', { class: 'wbody-wrap' }, layer, area);
  let entries: Line[] = [];
  let value = '';
  let composing = false;
  const update = (): void => {
    if (composing || (entries.length && value === area.value)) return;
    value = area.value;
    const lines = value.split('\n');
    let a = 0;
    while (a < entries.length && a < lines.length && entries[a]?.text === lines[a]) a++;
    let b = 0;
    while (
      b < entries.length - a &&
      b < lines.length - a &&
      entries[entries.length - 1 - b]?.text === lines[lines.length - 1 - b]
    )
      b++;
    const end = entries.length - b;
    const tail = entries.slice(end);
    const next = entries.slice(0, a);
    let state = next.at(-1)?.after ?? '';
    const fragment = document.createDocumentFragment();
    for (let i = a; i < lines.length - b; i++) {
      const entry = draw(lines[i] ?? '', state);
      next.push(entry);
      fragment.append(entry.node);
      state = entry.after;
    }
    for (let i = a; i < end; i++) entries[i]?.node.remove();
    layer.insertBefore(fragment, tail[0]?.node ?? null);
    for (const entry of tail) {
      if (entry.before === state) {
        next.push(entry);
        state = entry.after;
      } else {
        const changed = draw(entry.text, state);
        entry.node.replaceWith(changed.node);
        next.push(changed);
        state = changed.after;
      }
    }
    entries = next;
  };
  area.addEventListener('compositionstart', () => {
    composing = true;
    el.classList.add('composing');
  });
  area.addEventListener('compositionend', () => {
    composing = false;
    update();
    el.classList.remove('composing');
  });
  area.addEventListener('input', update);
  update();

  const topLine = (y: number): number => {
    let lo = 0;
    let hi = entries.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if ((entries[mid]?.node.getBoundingClientRect().bottom ?? 0) <= y) lo = mid + 1;
      else hi = mid;
    }
    return Math.min(lo + 1, entries.length);
  };

  // For image drops only: briefly hit-test the identical glyph layer, not the textarea's shadow DOM.
  const point = (x: number, y: number): number => {
    const box = layer.getBoundingClientRect();
    if (y < box.top) return 0;
    if (y >= box.bottom) return area.value.length;
    el.classList.add('hit-source');
    let range = document.caretRangeFromPoint?.(x, y);
    if (!range) {
      const caret = document.caretPositionFromPoint?.(x, y);
      if (caret) {
        range = document.createRange();
        range.setStart(caret.offsetNode, caret.offset);
      }
    }
    el.classList.remove('hit-source');
    if (!range || !layer.contains(range.startContainer)) return area.selectionStart;
    const parent =
      range.startContainer instanceof Element
        ? range.startContainer
        : range.startContainer.parentElement;
    const line = parent?.closest('.wsource-line');
    const index = entries.findIndex((entry) => entry.node === line);
    if (index < 0 || !line) return area.selectionStart;
    const prefix = document.createRange();
    prefix.selectNodeContents(line);
    prefix.setEnd(range.startContainer, range.startOffset);
    let at = prefix.toString().length;
    for (let i = 0; i < index; i++) at += (entries[i]?.text.length ?? 0) + 1;
    return at;
  };
  return { el, layer, update, topLine, point };
}
