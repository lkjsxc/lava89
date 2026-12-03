// Where the cards of a body stand in its reading order (docs/design.md, Embedded posts; owner, 2026-12-03 05:12 JST:
// quotes should not all go to the end). Pure: the views draw what this decides.
//
// - A quote written in the text carries its `place`; a post named in the words is a reference with a target. Either
//   one alone on its line stands where it was written; one inside a sentence stays a short link and its card
//   follows the end of that line.
// - A quote with no place (a q tag alone) has no position to keep: it follows the words, in the engine's order.
// - Named posts are bounded (CARD_LIMIT, then "+N" at the end); a post already drawn is never drawn twice.
import type { Quote, Segment } from '../engine/protocol.ts';
import { CARD_LIMIT, hasTarget, standalone, type Target } from './reference-post.ts';

export type Card =
  | { readonly k: 'quote'; readonly quote: Quote }
  | { readonly k: 'ref'; readonly target: Target };
export type Piece = Card | { readonly k: 'words'; readonly segments: readonly Segment[] };
export type Flow = { readonly pieces: readonly Piece[]; readonly hidden: readonly Target[] };

type Anchor = { readonly card: Card; readonly late: boolean };

/** Does the place before segment `at` start a line? Only text holds line breaks; spaces and tabs do not count. */
function lineStart(list: readonly Segment[], at: number): boolean {
  const before = list[at - 1];
  if (!before) return true;
  if (before.k !== 'text') return false;
  const rest = before.text.replace(/[ \t]*$/, '');
  return rest === '' || rest.endsWith('\n');
}

function anchorsOf(
  list: readonly Segment[],
  quotes: readonly Quote[],
  limit: number,
): { at: Map<number, Anchor[]>; tail: Card[]; hidden: Target[]; lifted: Set<number> } {
  const at = new Map<number, Anchor[]>();
  const put = (i: number, anchor: Anchor): void => {
    at.set(i, [...(at.get(i) ?? []), anchor]);
  };
  const tail: Card[] = [];
  for (const quote of quotes) {
    const place = quote.place;
    if (place === undefined || !Number.isInteger(place) || place < 0) {
      tail.push({ k: 'quote', quote });
      continue;
    }
    const i = Math.min(place, list.length);
    put(i, { card: { k: 'quote', quote }, late: !lineStart(list, i) });
  }
  const seen = new Set(quotes.map((q) => q.id));
  const hidden: Target[] = [];
  const lifted = new Set<number>();
  let shown = 0;
  list.forEach((s, i) => {
    if (!hasTarget(s)) return;
    const alone = standalone(list, i);
    if (alone) lifted.add(i);
    if (seen.has(s.quote.id)) return;
    seen.add(s.quote.id);
    if (shown >= limit) {
      hidden.push(s);
      return;
    }
    shown += 1;
    put(alone ? i : i + 1, { card: { k: 'ref', target: s }, late: !alone });
  });
  return { at, tail, hidden, lifted };
}

/** The line breaks beside a card go with it: the words next to a card neither start nor end with one. */
function trimmed(list: readonly Segment[], start: boolean, end: boolean): Segment[] {
  const out = [...list];
  const text = (i: number): string | undefined => {
    const s = out[i];
    return s?.k === 'text' ? s.text : undefined;
  };
  const set = (i: number, value: string): void => {
    if (value) out[i] = { k: 'text', text: value };
    else out.splice(i, 1);
  };
  for (let first = text(0); start && first !== undefined && /^\s*\n/.test(first); first = text(0))
    set(0, first.replace(/^\s*\n/, ''));
  for (
    let last = text(out.length - 1);
    end && last !== undefined && /\s$/.test(last);
    last = text(out.length - 1)
  )
    set(out.length - 1, last.trimEnd());
  return out;
}

export function planFlow(
  list: readonly Segment[],
  quotes: readonly Quote[] = [],
  limit = CARD_LIMIT,
): Flow {
  const { at, tail, hidden, lifted } = anchorsOf(list, quotes, limit);
  const raw: (Card | Segment[])[] = [];
  let words: Segment[] = [];
  let waiting: Card[] = [];
  const flush = (): void => {
    if (words.length) raw.push(words);
    words = [];
  };
  const emit = (cards: readonly Card[]): void => {
    if (!cards.length) return;
    flush();
    raw.push(...cards);
  };
  for (let i = 0; i <= list.length; i += 1) {
    for (const anchor of at.get(i) ?? []) {
      if (anchor.late) waiting.push(anchor.card);
      else {
        emit(waiting);
        waiting = [];
        emit([anchor.card]);
      }
    }
    const s = list[i];
    if (!s || lifted.has(i)) continue;
    const cut = s.k === 'text' && waiting.length ? s.text.indexOf('\n') : -1;
    if (s.k !== 'text' || cut < 0) {
      words.push(s);
      continue;
    }
    words.push({ ...s, text: s.text.slice(0, cut) });
    emit(waiting);
    waiting = [];
    const rest = s.text.slice(cut + 1);
    if (rest) words.push({ ...s, text: rest });
  }
  flush();
  raw.push(...waiting, ...tail);
  const pieces: Piece[] = [];
  raw.forEach((p, i) => {
    if (!Array.isArray(p)) return pieces.push(p);
    const segments = trimmed(p, i > 0, i < raw.length - 1);
    if (segments.some((s) => s.k !== 'text' || s.text.trim()))
      pieces.push({ k: 'words', segments });
  });
  return { pieces, hidden };
}
