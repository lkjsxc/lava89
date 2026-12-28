// What the search line means, in words: a chip for each condition, one quiet notice, and edits to one piece.
// The typed line is the only truth (docs/design.md, Search); everything here is read from it.
import type { SubState } from '../engine/protocol.ts';
import { formatPeriodInput } from '../shared/date-input.ts';
import { getLang, type Key, t } from '../shared/i18n.ts';
import type { Problem, Search, Term, Key as TermKey } from '../shared/search-query.ts';

export type People = NonNullable<SubState['searchPeople']>;
export type Notice = { text: string; fix?: { label: string; line: string } };
type Span = readonly [number, number];

/** One piece of the line made positive, negative or removed. Every other character stays as typed. */
export function editPiece(line: string, [start, end]: Span, state: 'only' | 'not' | 'any'): string {
  if (state === 'any') {
    if (/\s/.test(line.charAt(end))) return line.slice(0, start) + line.slice(end + 1);
    return line.slice(0, Math.max(0, start - 1)) + line.slice(end);
  }
  const body = line.slice(start, end).replace(/^[-－]/, '');
  return line.slice(0, start) + (state === 'not' ? '-' : '') + body + line.slice(end);
}

/** How the line treats one value: asked for, left out, or not mentioned. */
export function stateOf(s: Search, key: TermKey, value: string): 'only' | 'not' | 'any' {
  const term = s.terms.find((x) => x.key === key && x.values.includes(value));
  return term ? (term.not ? 'not' : 'only') : 'any';
}

const unit = (value: string): readonly [number, 'day' | 'hour'] | undefined => {
  const m = /^(\d+)([dh])$/.exec(value);
  return m ? [Number(m[1]), m[2] === 'h' ? 'hour' : 'day'] : undefined;
};
const span = (n: number, of: 'day' | 'hour'): string =>
  new Intl.NumberFormat(getLang(), { style: 'unit', unit: of, unitDisplay: 'long' }).format(n);
const dateWords = (value: string): string => {
  const ago = unit(value);
  if (ago) return new Intl.RelativeTimeFormat(getLang()).format(-ago[0], ago[1]);
  if (value.startsWith('@')) return formatPeriodInput(Number(value.slice(1)));
  return value.replaceAll('-', '/');
};
const languageName = (code: string): string => {
  try {
    return new Intl.DisplayNames(getLang(), { type: 'language' }).of(code) ?? code;
  } catch {
    return code;
  }
};
export const either = (words: readonly string[]): string =>
  new Intl.ListFormat(getLang(), { type: 'disjunction' }).format(words);

/** A value in the reader's words. A person's name comes from the engine's answer, not from here. */
export function valueWords(key: TermKey, value: string): string {
  if (key === 'is' || key === 'has') return t(`search.${key}.${value}` as Key);
  if (key === 'lang') return languageName(value);
  if (key === 'tag') return `#${value}`;
  if (key === 'since' || key === 'until') return dateWords(value);
  if ((key === 'from' || key === 'to') && /^(me|follows)$/i.test(value))
    return t(`search.${value.toLowerCase()}` as Key);
  return value;
}

/** The sentence a chip is: words around `{v}`, where the value goes. Null for a plain word, which the field shows. */
export function chipWords(term: Term): { key: Key; values: string[] } | null {
  if (term.key === 'text')
    return term.not ? { key: 'search.chip.notText', values: [...term.values] } : null;
  const past =
    term.key === 'since' && !term.not && term.values.length === 1 && unit(term.values[0] ?? '');
  if (past) return { key: 'search.chip.past', values: [span(...past)] };
  const name = term.not ? `not${term.key.charAt(0).toUpperCase()}${term.key.slice(1)}` : term.key;
  return {
    key: `search.chip.${name}` as Key,
    values: term.values.map((v) => valueWords(term.key, v)),
  };
}

function problemWords(line: string, p: Problem): Notice {
  if (p.kind === 'open-quote') return { text: t('search.openQuote') };
  if (p.kind === 'unknown-key') {
    const [start, end] = p.at;
    const piece = line.slice(start, end);
    const fix = p.near && {
      label: t('search.useKey', { key: `${p.near}:` }),
      line: line.slice(0, start) + piece.replace(/[a-z]+[:：]/i, `${p.near}:`) + line.slice(end),
    };
    return { text: t('search.unknownKey', { key: `${p.key}:` }), ...(fix ? { fix } : {}) };
  }
  const key = `${p.key}:`;
  if (p.allowed)
    return {
      text: t('search.badValue', { key, values: p.allowed.join(getLang() === 'ja' ? '、' : ', ') }),
    };
  if (p.key === 'since' || p.key === 'until') return { text: t('search.badDate', { key }) };
  if (p.key === 'lang') return { text: t('search.badLang', { key }) };
  return { text: t('search.badPerson', { key }) };
}

/** The one line under the field: the first thing the reader should know. `caret` is where they are typing, and the
 * piece under it is never commented on; null once they have finished. */
export function noticeOf(
  line: string,
  s: Search,
  people: People,
  caret: number | null,
): Notice | null {
  const typing = ([start, end]: Span): boolean => caret !== null && caret >= start && caret <= end;
  const problem = s.problems.find((p) => !typing(p.at));
  if (problem) return problemWords(line, problem);
  const count = (key: TermKey, value: string): number | undefined =>
    people.find((x) => x.key === key && x.value === value)?.count;
  for (const term of s.terms) {
    if ((term.key !== 'from' && term.key !== 'to') || typing(term.at)) continue;
    const missing = term.values.find((v) => count(term.key, v) === 0);
    if (missing === undefined) continue;
    // Several `from:` are alternatives, so the others may still find someone.
    const others = s.terms
      .filter((x) => x.key === term.key && !x.not && (x === term || term.key === 'from'))
      .flatMap((x) => x.values);
    const nothing = !term.not && others.every((v) => count(term.key, v) === 0);
    return {
      text: t(nothing ? 'search.nobodyNothing' : 'search.nobody', {
        name: valueWords(term.key, missing),
      }),
    };
  }
  return s.terms.length && !s.askable ? { text: t('search.newestOnly') } : null;
}
