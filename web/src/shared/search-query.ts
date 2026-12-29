import type { Query } from '../engine/protocol.ts';
import type { Filter } from '../views/filter-bar.ts';
import { searchDate } from './search-dates.ts';

export type Key = NonNullable<Query['terms']>[number]['key'];
type Span = readonly [number, number];
export type Term = { key: Key; values: readonly string[]; not: boolean; phrase: boolean; at: Span };
export type Problem = {
  kind: 'unknown-key' | 'bad-value' | 'open-quote';
  at: Span;
  key: string;
  near?: Key;
  allowed?: readonly string[];
};
export type Search = { terms: readonly Term[]; problems: readonly Problem[]; askable: boolean };
const keys: Key[] = ['from', 'to', 'tag', 'is', 'has', 'lang', 'since', 'until'];
const quoteMark = /["“”„＂]/;
const choices: Partial<Record<Key, readonly string[]>> = {
  is: ['post', 'reply', 'repost', 'article'],
  has: ['image', 'video', 'media', 'link'],
};

function near(name: string): Key | undefined {
  return keys.find((key) => {
    if (Math.abs(name.length - key.length) > 1) return false;
    let i = 0;
    while (i < name.length && name[i] === key[i]) i++;
    const a = name.slice(i);
    const b = key.slice(i);
    return (
      a.slice(1) === b ||
      b.slice(1) === a ||
      a.slice(1) === b.slice(1) ||
      (a.length >= 2 && a[0] === b[1] && a[1] === b[0] && a.slice(2) === b.slice(2))
    );
  });
}

// Offsets use the field's UTF-16 coordinates. Keep original spellings and separators for edits.
function* pieces(line: string) {
  let i = 0;
  while (i < line.length) {
    if (/\s/.test(line.charAt(i))) {
      i++;
      continue;
    }
    const start = i;
    const not = /[-－]/.test(line.charAt(i));
    if (not) i++;
    const body = i;
    const prefix = /^(?:([a-z]+)[:：](?!\/\/)|[#＃])/i.exec(line.slice(i));
    const name = prefix ? (prefix[1]?.toLowerCase() ?? 'tag') : '';
    const key = keys.find((k) => k === name);
    if (key) i += prefix?.[0].length ?? 0;
    const offset = i;
    const values: string[] = [];
    const cuts: number[] = [];
    let open = false;
    let phrase = false;
    let value = '';
    for (; i < line.length; i++) {
      const c = line.charAt(i);
      if (!open && /\s/.test(c)) break;
      if (quoteMark.test(c)) {
        open = !open;
        phrase = true;
      } else if (
        open &&
        c === '\\' &&
        (line[i + 1] === '\\' || quoteMark.test(line.charAt(i + 1)))
      ) {
        value += line.charAt(++i);
      } else if (!open && key && /[,，]/.test(c)) {
        cuts.push(i);
        values.push(value);
        value = '';
      } else value += c;
    }
    values.push(value);
    yield { at: [start, i] as const, body, offset, not, name, key, values, cuts, open, phrase };
  }
}

function normalize(key: Key, value: string): string {
  if (key === 'from' || key === 'to') return value.replace(/^@/, '');
  if (key === 'text') return value;
  if (key === 'tag') return value.replace(/^[#＃]/, '').toLowerCase();
  return value.toLowerCase().replaceAll('－', '-');
}

function valid(key: Key, value: string): boolean {
  if (!value.trim()) return false;
  if (key === 'since' || key === 'until') return searchDate(key, value, new Date()) !== undefined;
  if (key === 'lang') return /^[a-z]{2,3}$/.test(value);
  if (key === 'to' && value.toLowerCase() === 'follows') return false;
  return choices[key]?.includes(value) ?? true;
}

export function parseSearch(line: string): Search {
  const terms: Term[] = [];
  const problems: Problem[] = [];
  for (const p of pieces(line)) {
    const { at, not, name, phrase } = p;
    const key = p.key ?? 'text';
    if (p.open) problems.push({ kind: 'open-quote', key, at });
    if (!p.key && name && at[1] > p.body + name.length + 1)
      problems.push({ kind: 'unknown-key', key: name, near: near(name), at });
    if (p.offset === at[1] || (p.values.length === 1 && !p.values[0]?.trim())) continue;
    const values = p.values.map((value) => normalize(key, value));
    if (!values.every((v) => valid(key, v))) {
      problems.push({ kind: 'bad-value', at, key, allowed: choices[key] });
      continue;
    }
    terms.push({ key, values, not, phrase, at });
  }
  const askable = terms.some((t) => !t.not && t.key !== 'has' && t.key !== 'lang');
  return { terms, problems, askable };
}

function encode(key: Key, value: string): string {
  const quote =
    quoteMark.test(value) ||
    /[\s,，]/.test(value) ||
    (key === 'text' && /^([-－#＃]|[a-z]+[:：])/i.test(value));
  const literal = quote ? `"${value.replace(/["“”„＂\\]/g, '\\$&')}"` : value;
  return key === 'text' ? literal : `${key}:${literal}`;
}

/** An open quote reaches the end of the line, so it is closed before anything is written after it. */
function closed(line: string): string {
  const open = (text: string): boolean => [...pieces(text)].some((p) => p.open);
  // A backslash at the end would take the first quote as its own.
  return ['', '"', '\\"'].map((end) => line + end).find((text) => !open(text)) ?? line;
}

function append(typed: string, piece: string): string {
  const line = closed(typed);
  return line && !/\s$/.test(line) ? `${line} ${piece}` : line + piece;
}

export function setTerm(
  line: string,
  key: Key,
  value: string,
  state: 'only' | 'not' | 'any',
): string {
  const wanted = normalize(key, value).toLowerCase();
  const sign = state === 'not' ? '-' : '';
  for (const p of pieces(line)) {
    if ((p.key ?? 'text') !== key) continue;
    const index = p.values.findIndex((v) => normalize(key, v).toLowerCase() === wanted);
    if (index < 0) continue;
    const [start, end] = p.at;
    if (state !== 'any' && p.not === (state === 'not')) return line;
    if (p.cuts.length) {
      const left = index ? (p.cuts[index - 1] as number) : p.offset;
      const right = index ? (p.cuts[index] ?? end) : (p.cuts[0] as number) + 1;
      const kept = line.slice(0, left) + line.slice(right, end);
      return (state === 'any' ? kept : append(kept, sign + encode(key, value))) + line.slice(end);
    }
    if (state !== 'any') return line.slice(0, start) + sign + line.slice(p.body);
    if (/\s/.test(line.charAt(end))) return line.slice(0, start) + line.slice(end + 1);
    return line.slice(0, Math.max(0, start - 1)) + line.slice(end);
  }
  return state === 'any' ? line : append(line, sign + encode(key, value));
}

export function fromOldFilter(line: string, old: Filter): string {
  for (const person of old.people ?? []) line = append(line, encode('from', person));
  for (const [key, edge] of [
    ['since', old.start ?? old.dates?.start],
    ['until', old.end ?? old.dates?.end],
  ] as const) {
    if (edge !== undefined && edge !== '')
      line = append(line, encode(key, typeof edge === 'number' ? `@${edge}` : edge));
  }
  if (old.replies === false) line = append(line, '-is:reply');
  if (old.reposts === false) line = append(line, '-is:repost');
  if (old.media) line = append(line, old.media === 'only' ? 'has:media' : '-has:media');
  return line;
}

export function completeAt(line: string, caret: number) {
  if (!Number.isInteger(caret) || caret < 0 || caret > line.length) return null;
  for (const p of pieces(line)) {
    if (caret < p.at[0] || caret > p.at[1]) continue;
    const key = caret >= p.offset ? (p.key ?? null) : null;
    let typed = line.slice(key ? p.offset : p.body, caret);
    if (quoteMark.test(typed.charAt(0))) typed = typed.slice(1);
    if (quoteMark.test(typed.slice(-1))) typed = typed.slice(0, -1);
    if (!key && !/^[a-z]*$/i.test(typed)) return null;
    return { at: p.at, key, typed, not: p.not };
  }
  return null;
}

export function searchFields(s: Search, now: Date): Partial<Query> {
  const terms = s.terms.map(({ key, values, not }) => ({
    key,
    not,
    values:
      key === 'since' || key === 'until'
        ? values.map((v) => String(searchDate(key, v, now)))
        : values,
  }));
  return { terms };
}
