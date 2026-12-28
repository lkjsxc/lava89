// What the Trending tab draws from one snapshot (docs/design.md#trending-tab): the words for its scope, coverage and
// gaps, and the three ranked sections. Everything here is drawn from the engine's tables as given; nothing is counted.
import type {
  Author,
  TrendingCoverage,
  TrendingNote,
  TrendingOutcome,
  TrendingQuery,
  TrendingTerm,
} from '../engine/protocol.ts';
import { clockOf, relativeTime } from '../shared/format.ts';
import { h } from '../shared/h.ts';
import { getLang, type Key, t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { setTerm } from '../shared/search-query.ts';
import { avatar } from './avatars.ts';
import { displayName, how, plainName } from './parts.ts';
import type { ViewEnv } from './registry.ts';

export type Section = 'hashtags' | 'terms' | 'notes';
export type Reason = Extract<TrendingOutcome, { kind: 'partial' }>['reasons'][number];
/** Rows a folded section shows; the engine sends at most 32 per table. */
export const FOLDED = 10;

const num = (n: number): string => new Intl.NumberFormat(getLang()).format(n);
const list = (parts: readonly string[]): string =>
  new Intl.ListFormat(getLang(), { type: 'conjunction', style: 'narrow' }).format(parts);

export const spanText = (w: TrendingQuery['window']): string => t(`trend.span.${w}` as Key);

export const basisText = (q: Pick<TrendingQuery, 'window' | 'cohort'>): string =>
  t(q.cohort === 'follows' ? 'trend.basis.follows' : 'trend.basis', { span: spanText(q.window) });

export const reasonsText = (reasons: readonly Reason[]): string =>
  list(reasons.map((r) => t(`trend.reason.${r}` as Key)));

/** One line: how much the counts rest on, and when they were taken. */
export function coverageText(c: TrendingCoverage, asOfS: number | undefined): string {
  const parts = [
    ...(c.cohortSize !== null ? [t('trend.followCount', { count: num(c.cohortSize) })] : []),
    t('trend.coverage', {
      notes: num(c.admittedNotes),
      acts: num(c.admittedReactions + c.admittedReposts),
      sources: num(c.sourceRelays),
      relays: num(c.configuredRelays),
    }),
    ...(asOfS ? [t('trend.asOf', { time: clockOf(asOfS * 1000) })] : []),
  ];
  return parts.join(' · ');
}

/** What was seen but left out, in words; empty when nothing was. */
export function missedText(c: TrendingCoverage): string {
  const gaps: [number, Key][] = [
    [c.noSourceEvidence, 'trend.missed.source'],
    [c.unresolvedTargets, 'trend.missed.unresolved'],
    [c.oversized, 'trend.missed.oversized'],
    [c.resourceOmitted, 'trend.missed.omitted'],
    [c.authorCapped, 'trend.missed.capped'],
  ];
  const named = gaps.filter(([n]) => n > 0).map(([n, key]) => t(key, { count: num(n) }));
  return named.length ? t('trend.missed', { list: list(named) }) : '';
}

function sectionHead(title: Key, caption: Key | null): HTMLElement {
  return h(
    'div',
    { class: 'trend-head' },
    h('h3', null, t(title)),
    caption ? h('span', { class: 'trend-caption faint' }, t(caption)) : null,
  );
}

function fold(
  section: Section,
  total: number,
  open: boolean,
  toggle: (s: Section) => void,
): HTMLElement | null {
  if (total <= FOLDED) return null;
  return h(
    'button',
    {
      class: 'lnk trend-more',
      type: 'button',
      'data-trend-more': section,
      'aria-expanded': String(open),
      onclick: () => toggle(section),
    },
    open ? t('trend.showFewer') : t('trend.showAll', { count: num(total) }),
  );
}

function termRow(rank: number, term: TrendingTerm, env: ViewEnv): HTMLElement {
  const hashtag = term.kind === 'hashtag';
  const fragment = term.kind === 'japaneseFragment';
  const label = hashtag ? `#${term.key}` : term.key;
  const go = (e: MouseEvent): void =>
    hashtag
      ? env.open('hashtag', { tag: term.key, title: label }, how(e))
      : env.open(
          'search',
          { text: setTerm('', 'text', term.key, 'only'), title: term.key },
          how(e),
        );
  return h(
    'li',
    null,
    h(
      'button',
      {
        class: 'trend-row',
        type: 'button',
        title: t('trend.term.people', { count: num(term.uniqueAuthors) }),
        onclick: (e) => go(e as MouseEvent),
        onauxclick: (e) => void ((e as MouseEvent).button === 1 && go(e as MouseEvent)),
      },
      h('span', { class: 'trend-rank' }, num(rank)),
      h(
        'span',
        {
          class: fragment ? 'trend-key trend-frag' : 'trend-key',
          dir: 'auto',
          title: fragment ? t('trend.fragment') : undefined,
        },
        label,
      ),
      h('span', { class: 'trend-count' }, num(term.uniqueAuthors)),
    ),
  );
}

export function termSection(
  section: 'hashtags' | 'terms',
  rows: readonly TrendingTerm[],
  open: boolean,
  toggle: (s: Section) => void,
  env: ViewEnv,
): HTMLElement {
  const shown = open ? rows : rows.slice(0, FOLDED);
  const fragments = section === 'terms' && rows.some((r) => r.kind === 'japaneseFragment');
  return h(
    'section',
    { class: 'trend-section', 'data-trend': section },
    sectionHead(
      section === 'hashtags' ? 'trend.hashtags' : 'trend.terms',
      rows.length ? 'trend.people' : null,
    ),
    rows.length
      ? h(
          'ol',
          { class: 'trend-list' },
          shown.map((r, i) => termRow(i + 1, r, env)),
        )
      : h('p', { class: 'trend-none muted' }, t(`trend.${section}.none` as Key)),
    fold(section, rows.length, open, toggle),
    fragments ? h('p', { class: 'trend-note faint' }, t('trend.fragments')) : null,
  );
}

function noteRow(
  rank: number,
  note: TrendingNote,
  author: Author,
  env: ViewEnv,
  now: number,
): HTMLElement {
  const name = plainName(author);
  const go = (e: MouseEvent): void => env.open('thread', { id: note.id, title: name }, how(e));
  const at = note.createdAtS * 1000;
  return h(
    'li',
    { 'data-author': note.author },
    h(
      'button',
      {
        class: 'trend-row trend-note-row',
        type: 'button',
        'aria-label': t('trend.note.open', { name }),
        onclick: (e) => go(e as MouseEvent),
        onauxclick: (e) => void ((e as MouseEvent).button === 1 && go(e as MouseEvent)),
      },
      h('span', { class: 'trend-rank' }, num(rank)),
      avatar(author, 'av'),
      h(
        'span',
        { class: 'trend-who' },
        h(
          'span',
          { class: 'trend-by' },
          h('b', { class: 'trend-name', dir: 'auto', title: name }, displayName(author)),
          h('time', { class: 'faint', title: clockOf(at) }, relativeTime(at, now, getLang())),
        ),
        h(
          'span',
          {
            class: 'trend-acts muted',
            title: t('trend.note.people', { count: num(note.engagementAuthors) }),
          },
          icon('heart'),
          t('trend.note.counts', {
            reactions: num(note.reactionAuthors),
            reposts: num(note.repostAuthors),
          }),
        ),
      ),
    ),
  );
}

export function noteSection(
  rows: readonly TrendingNote[],
  open: boolean,
  toggle: (s: Section) => void,
  env: ViewEnv,
  authorOf: (pubkey: string) => Author,
): HTMLElement {
  const shown = open ? rows : rows.slice(0, FOLDED);
  const now = Date.now();
  return h(
    'section',
    { class: 'trend-section trend-notes', 'data-trend': 'notes' },
    sectionHead('trend.notes', null),
    rows.length
      ? h(
          'ol',
          { class: 'trend-list' },
          shown.map((r, i) => noteRow(i + 1, r, authorOf(r.author), env, now)),
        )
      : h('p', { class: 'trend-none muted' }, t('trend.notes.none')),
    fold('notes', rows.length, open, toggle),
  );
}
