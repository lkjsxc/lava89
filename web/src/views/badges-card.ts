// Parts of the Badges tab: a badge's picture (or its monogram), its card in a grid, and the small faces of holders.
import type { Author, BadgeRow } from '../engine/protocol.ts';
import { relativeTime } from '../shared/format.ts';
import { h } from '../shared/h.ts';
import { getLang, t } from '../shared/i18n.ts';
import { loadImage, mediaSource } from '../shared/media-source.ts';
import { avatar } from './avatars.ts';
import { nameButton, plainName } from './parts.ts';
import type { ViewEnv } from './registry.ts';

export type BadgeEnv = {
  readonly env: ViewEnv;
  /** Opens the badge's own view inside this tab. */
  badge(row: Pick<BadgeRow, 'address'>): void;
  /** Opens a person's badges inside this tab. */
  person(a: Author): void;
  /** Whose counts a list card shows: everyone's, or only follows'. */
  readonly scope: () => 'recent' | 'following' | 'holder';
};

export const badgeName = (row: BadgeRow): string => row.name ?? row.identifier;

/** One letter on a tinted square: a badge without a picture, or whose picture failed, still has a face. */
function monogram(row: BadgeRow, cls: string): HTMLElement {
  let hash = 0;
  for (const c of row.address) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
  const letter = [...badgeName(row).trim()][0]?.toLocaleUpperCase() ?? '?';
  return h(
    'span',
    { class: `${cls} badge-mono`, style: `--badge-hue:${hash % 360}`, 'aria-hidden': 'true' },
    letter,
  );
}

/** The card's thumbnail, or with `full` the whole picture (the badge's own view is the reader's action). */
export function badgeArt(row: BadgeRow, cls: string, full = false): HTMLElement {
  const url = full ? (row.image ?? row.thumb) : (row.thumb ?? row.image);
  if (!url || !mediaSource(url)) return monogram(row, cls);
  const img = h('img', {
    class: cls,
    alt: '',
    loading: 'lazy',
    decoding: 'async',
    draggable: false,
    'data-animation-quiet': '',
  });
  loadImage(img, url, () => img.replaceWith(monogram(row, cls)));
  return img;
}

/** Up to five small faces, overlapping, with the names in the tooltip; never a control of its own. */
export function faces(people: readonly Author[]): HTMLElement | null {
  if (!people.length) return null;
  return h(
    'span',
    { class: 'badge-faces', title: people.map(plainName).join('\n'), 'aria-hidden': 'true' },
    people.slice(0, 5).map((a) => avatar(a, 'av badge-face')),
  );
}

const ago = (at: number): string => relativeTime(at, Date.now(), getLang());

/** What a card says under its name: a holder's award state, or how many in scope hold it and since when. */
function meta(row: BadgeRow, c: BadgeEnv): (Node | string | null)[] {
  if (row.status === 'checking') return [h('span', { class: 'muted' }, t('badges.checking'))];
  if (row.status === 'missing')
    return [
      h('span', { class: 'badge warn' }, t('badges.unverified')),
      h('span', { class: 'muted', title: t('badges.missing.hint') }, t('badges.missing')),
    ];
  if (row.status || c.scope() === 'holder')
    return row.awardedAt
      ? [h('span', { class: 'muted' }, t('badges.awarded', { time: ago(row.awardedAt) }))]
      : [];
  if (!row.holders) return [h('span', { class: 'muted' }, t('badges.unawarded'))];
  const held = t(c.scope() === 'following' ? 'badges.held.following' : 'badges.held', {
    count: String(row.holders),
  });
  return [
    faces(row.recent ?? []),
    h('span', { class: 'muted' }, row.awardedAt ? `${held} · ${ago(row.awardedAt)}` : held),
  ];
}

export function badgeCard(row: BadgeRow, c: BadgeEnv): HTMLElement {
  const name = badgeName(row);
  const open = (e: Event): void => {
    e.stopPropagation();
    c.badge(row);
  };
  const label = t('badges.open', { name });
  return h(
    'div',
    {
      class: `badge-card${row.status === 'missing' ? ' badge-missing' : ''}`,
      role: 'listitem',
      'data-badge': row.address,
    },
    h(
      'button',
      { class: 'badge-pic', type: 'button', 'aria-label': label, title: name, onclick: open },
      badgeArt(row, 'badge-img'),
    ),
    h(
      'div',
      { class: 'badge-body' },
      h(
        'button',
        { class: 'lnk badge-title', type: 'button', dir: 'auto', title: name, onclick: open },
        name,
      ),
      h(
        'span',
        { class: 'badge-by muted' },
        h('span', null, t('badges.issuer')),
        nameButton(row.issuer, c.env, 'name'),
      ),
      h('span', { class: 'badge-meta' }, meta(row, c)),
    ),
  );
}
