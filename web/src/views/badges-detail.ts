// The Badges tab's two detail views: one badge (its picture, issuer, description and who holds it) and one person's
// badges (pinned first, then other awards). Both draw only what the engine checked (docs/badges.md).
import type { Author, BadgeRow } from '../engine/protocol.ts';
import { fullTime, relativeTime } from '../shared/format.ts';
import { h } from '../shared/h.ts';
import { getLang, type Key, t } from '../shared/i18n.ts';
import { type BadgeEnv, badgeArt, badgeCard, badgeName } from './badges-card.ts';
import { type BadgeFeed, settled } from './badges-feed.ts';
import { hubSection } from './hub.ts';
import { copy, faceButton, nameButton, plainName } from './parts.ts';

export const note = (key: Key, vars?: Record<string, string>): HTMLElement =>
  h('div', { class: 'fstate muted', role: 'status' }, t(key, vars));
export const coverage = (): HTMLElement =>
  h('p', { class: 'badge-coverage' }, t('badges.coverage'));
export const back = (label: string, go: () => void): HTMLElement =>
  h('button', { class: 'lnk badge-back', type: 'button', onclick: go }, `‹ ${label}`);

/** Loading, failed or not found, for a view whose rows have not come. */
function waiting(feed: BadgeFeed): HTMLElement {
  const s = feed.state;
  if (s?.phase === 'failed')
    return note(/unsupported|invalid/i.test(s.error ?? '') ? 'badges.invalid' : 'feed.failed');
  return note(settled(s) ? 'badges.notFound' : 'badges.looking');
}

const ago = (at: number): string => relativeTime(at, Date.now(), getLang());

function holderRow(a: Author, at: number, c: BadgeEnv): HTMLElement {
  return h(
    'div',
    { class: 'badge-holder', role: 'listitem' },
    faceButton(a, c.env, 'av'),
    h(
      'button',
      {
        class: 'lnk badge-holder-open',
        type: 'button',
        title: t('badges.theirs'),
        onclick: () => c.person(a),
      },
      h('span', { class: 'badge-holder-name', dir: 'auto' }, plainName(a)),
      h('span', { class: 'muted', title: fullTime(at) }, t('badges.awarded', { time: ago(at) })),
    ),
  );
}

export function badgeDetail(feed: BadgeFeed, c: BadgeEnv, nav: HTMLElement): Node[] {
  const row: BadgeRow | undefined = feed.badges[0];
  if (!row) return [nav, waiting(feed)];
  const name = badgeName(row);
  const holders = feed.holders;
  const newest = holders[0]?.at;
  const facts = [
    t('badges.held', { count: String(row.holders ?? holders.length) }),
    newest ? t('badges.lastAwarded', { time: ago(newest) }) : null,
  ].filter(Boolean);
  const actions = h(
    'div',
    { class: 'badge-actions' },
    row.naddr
      ? h(
          'button',
          { class: 'btn', type: 'button', onclick: () => void copy(c.env, `nostr:${row.naddr}`) },
          t('badges.copy'),
        )
      : null,
    h(
      'button',
      { class: 'btn', type: 'button', onclick: () => c.person(row.issuer) },
      t('badges.issuerBadges'),
    ),
  );
  const about: Node | null = row.description
    ? h('p', { class: 'badge-desc', dir: 'auto' }, row.description)
    : row.defined
      ? null
      : note('badges.undefined');
  const nodes: (Node | null)[] = [
    nav,
    h(
      'div',
      { class: 'badge-hero' },
      badgeArt(row, 'badge-big', true),
      h(
        'div',
        { class: 'badge-hero-text' },
        h('h2', { class: 'badge-name', dir: 'auto', title: name }, name),
        h(
          'div',
          { class: 'badge-by muted' },
          h('span', null, t('badges.issuer')),
          faceButton(row.issuer, c.env, 'av badge-face'),
          nameButton(row.issuer, c.env, 'name'),
        ),
        h('div', { class: 'badge-facts muted' }, facts.join(' · ')),
        actions,
      ),
    ),
    about,
    h(
      'section',
      { class: 'hub-section' },
      h('div', { class: 'hub-section-head' }, h('h3', null, t('badges.section.holders'))),
      holders.length
        ? h(
            'div',
            { class: 'badge-holders', role: 'list' },
            holders.map((r) => holderRow(r.person, r.at, c)),
          )
        : note(settled(feed.state) ? 'badges.empty.holders' : 'badges.looking'),
    ),
    coverage(),
  ];
  return nodes.filter((n): n is Node => !!n);
}

/** Grid sections of a holder's badges: the profile's pinned ones in order, then the rest. */
export function heldSections(
  rows: readonly BadgeRow[],
  c: BadgeEnv,
  empty: Key,
  feed: BadgeFeed,
): Node[] {
  const pinned = rows.filter((r) => r.pinned !== undefined);
  const others = rows.filter((r) => r.pinned === undefined);
  const refused = feed.state?.badges?.refused ?? 0;
  const out: Node[] = [];
  if (refused)
    out.push(h('p', { class: 'badge-refused' }, t('badges.refused', { count: String(refused) })));
  if (!rows.length) {
    out.push(
      note(
        feed.state?.phase === 'failed'
          ? 'feed.failed'
          : settled(feed.state)
            ? empty
            : 'badges.looking',
      ),
    );
    return out;
  }
  const grid = (list: readonly BadgeRow[]) => list.map((r) => badgeCard(r, c));
  if (pinned.length) out.push(hubSection('badges.section.pinned', grid(pinned), null));
  if (others.length)
    out.push(
      hubSection(
        pinned.length ? 'badges.section.awarded' : 'badges.section.mine',
        grid(others),
        null,
      ),
    );
  return out;
}

export function personDetail(feed: BadgeFeed, c: BadgeEnv, nav: HTMLElement, who?: Author): Node[] {
  const head = who
    ? h(
        'div',
        { class: 'badge-person' },
        faceButton(who, c.env, 'av'),
        h('h2', { class: 'badge-name', dir: 'auto', title: plainName(who) }, plainName(who)),
        h(
          'button',
          {
            class: 'btn',
            type: 'button',
            onclick: () => c.env.open('profile', { pubkey: who.pubkey, title: plainName(who) }),
          },
          t('badges.profile'),
        ),
      )
    : null;
  // The reader muted this person: the engine leaves their badges out, so say why rather than "none found".
  const body = feed.state?.badges?.muted
    ? [note('badges.muted')]
    : !feed.rows.length && feed.state?.phase === 'failed'
      ? [waiting(feed)]
      : [...heldSections(feed.badges, c, 'badges.empty.person', feed), coverage()];
  return head ? [nav, head, ...body] : [nav, ...body];
}
