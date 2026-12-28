// Where the cards of a body stand in its reading order (docs/design.md, Embedded posts; owner, 2026-12-03 05:12 JST:
// quotes should not all go to the end). Pure: the views draw what this decides.
//
// - A quote written in the text carries its `place`; a post named in the words is a reference with a target. The card
//   stands where the post was written and its link leaves the words: a card and a link would say the same thing twice
//   (owner Post 370888). Only a mark or a bracket left on the line stays with it, before the card.
// - A profile named inside a sentence is a word of it, like a mention: it stays, and its card follows the line.
// - A quote with no place (a q tag alone) that the words do not name follows the words, in the engine's order.
// - A post already drawn is never drawn twice.
import type { Quote, Segment } from '../engine/protocol.ts';
import { hasTarget, standalone, type Target } from './reference-post.ts';

export type Card =
  | { readonly k: 'quote'; readonly quote: Quote }
  | { readonly k: 'ref'; readonly target: Target };
export type Piece = Card | { readonly k: 'words'; readonly segments: readonly Segment[] };
export type Flow = { readonly pieces: readonly Piece[] };

type Anchor = { readonly card: Card; readonly late: boolean };
const quoteIdentity = (quote: Quote): string => quote.address?.coordinate ?? quote.id;

/** Does the place before segment `at` start a line? Only text holds line breaks; spaces and tabs do not count. */
function lineStart(list: readonly Segment[], at: number): boolean {
  const before = list[at - 1];
  if (!before) return true;
  if (before.k !== 'text') return false;
  const rest = before.text.replace(/[ \t]*$/, '');
  return rest === '' || rest.endsWith('\n');
}

/** Is nothing but marks, spaces and other references left on the line after segment `at`? */
function endsLine(list: readonly Segment[], at: number): boolean {
  for (const s of list.slice(at + 1)) {
    if (s.k === 'ref' && !s.written) continue;
    if (s.k !== 'text') return false;
    const [line = '', more] = s.text.split('\n', 2);
    if (/[^\p{P}\s]/u.test(line)) return false;
    if (more !== undefined) return true;
  }
  return true;
}

/** Where the words name a placed quote: the engine leaves a link just before the place of one inside a sentence. */
export function writtenAt(list: readonly Segment[], quote: Quote, place: number): number {
  const s = list[place - 1];
  if (s?.k !== 'ref' || s.written) return -1;
  return !hasTarget(s) || quoteIdentity(s.quote) === quoteIdentity(quote) ? place - 1 : -1;
}

function anchorsOf(
  list: readonly Segment[],
  quotes: readonly Quote[],
): {
  at: Map<number, Anchor[]>;
  tail: Card[];
  lifted: ReadonlySet<number>;
  elided: ReadonlySet<number>;
} {
  const at = new Map<number, Anchor[]>();
  const put = (i: number, anchor: Anchor): void => {
    const current = at.get(i);
    if (current) current.push(anchor);
    else at.set(i, [anchor]);
  };
  const tail: Card[] = [];
  const seen = new Set<string>();
  const lifted = new Set<number>();
  const elided = new Set<number>();
  /** The card of the reference at `i`, in its place. */
  const stand = (i: number, card: Card, profile: boolean): void => {
    const alone = standalone(list, i);
    const ends = endsLine(list, i);
    if (alone || !profile) lifted.add(i);
    put(alone || (!ends && !profile) ? i : i + 1, { card, late: !alone && (ends || profile) });
  };
  for (const quote of quotes) {
    const identity = quoteIdentity(quote);
    if (seen.has(identity)) continue;
    seen.add(identity);
    const place = quote.place;
    const placed = place !== undefined && Number.isInteger(place) && place >= 0;
    const card: Card = { k: 'quote', quote };
    const named = placed
      ? writtenAt(list, quote, place)
      : list.findIndex((s) => hasTarget(s) && quoteIdentity(s.quote) === identity);
    if (named >= 0) {
      stand(named, card, quote.address?.kind === 'profile');
      continue;
    }
    if (!placed) {
      tail.push(card);
      continue;
    }
    const i = Math.min(place, list.length);
    put(i, { card, late: !lineStart(list, i) });
  }
  list.forEach((s, i) => {
    if (lifted.has(i) || !hasTarget(s)) return;
    const profile = s.quote.address?.kind === 'profile';
    const identity = quoteIdentity(s.quote);
    if (seen.has(identity)) {
      // Named again: the card is already here, so a second link would only repeat it (owner Post 370888).
      if (standalone(list, i) || (!profile && endsLine(list, i))) lifted.add(i);
      else if (!profile) elided.add(i);
      return;
    }
    seen.add(identity);
    stand(i, { k: 'ref', target: s }, profile);
  });
  return { at, tail, lifted, elided };
}

/** Inside a sentence whose card stands elsewhere "…" holds the link's place: without it the sentence would break. */
const elide = (list: readonly Segment[], at: ReadonlySet<number>): readonly Segment[] =>
  at.size ? list.map((s, i) => (at.has(i) ? { k: 'text', text: '…' } : s)) : list;

/** A link lifted out of its line leaves no gap before a mark, and takes an empty pair of brackets with it. */
function unbracket(list: readonly Segment[], lifted: ReadonlySet<number>): Segment[] {
  const out = [...list];
  for (const i of lifted) {
    const [a, b] = [out[i - 1], out[i + 1]];
    if (a?.k !== 'text' || b?.k !== 'text') continue;
    const open = /[(（[「『【]\s*$/.exec(a.text);
    const close = /^\s*[)）\]」』】]/.exec(b.text);
    if (!open || !close) {
      // A full stop or a comma left behind moves up to the word before it.
      if (/^\s*[\p{Pe}\p{Po}]/u.test(b.text)) out[i - 1] = { ...a, text: a.text.trimEnd() };
      continue;
    }
    out[i - 1] = { ...a, text: a.text.slice(0, open.index) };
    out[i + 1] = { ...b, text: b.text.slice(close[0].length) };
  }
  return out;
}

/** The words of a small card that has these posts as cards under it: their links go, or leave "…" inside a
 * sentence, as the cards stand below. The blank lines a lifted link or picture left at the end go as well: they only push the text into
 * the fade that says there is more. */
export function wordsBeside(
  list: readonly Segment[],
  shown: (s: Segment, at: number) => boolean,
): readonly Segment[] {
  const lifted = new Set<number>();
  const elided = new Set<number>();
  list.forEach((s, i) => {
    if (s.k !== 'ref' || !shown(s, i)) return;
    if (standalone(list, i) || endsLine(list, i)) lifted.add(i);
    else elided.add(i);
  });
  return trimmed(
    unbracket(elide(list, elided), lifted).filter((_, i) => !lifted.has(i)),
    false,
    true,
  );
}

/** The line breaks beside a card go with it: the words next to a card neither start nor end with one. */
function trimmed(list: readonly Segment[], start: boolean, end: boolean): Segment[] {
  const out = list.filter((s) => s.k !== 'text' || s.text);
  const text = (i: number): string | undefined => {
    const s = out[i];
    return s?.k === 'text' ? s.text : undefined;
  };
  const set = (i: number, value: string): void => {
    if (value) out[i] = { k: 'text', text: value };
    else out.splice(i, 1);
  };
  // Words that went on after a card on their own line start without the space that stood between.
  const head = text(0);
  if (start && head !== undefined && !/^\s*\n/.test(head)) set(0, head.trimStart());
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

export function planFlow(source: readonly Segment[], quotes: readonly Quote[] = []): Flow {
  const { at, tail, lifted, elided } = anchorsOf(source, quotes);
  const list = unbracket(elide(source, elided), lifted);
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
  return { pieces };
}
