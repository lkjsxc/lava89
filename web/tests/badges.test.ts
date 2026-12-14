import { describe, expect, it, vi } from 'vitest';
import { badgeRows, badgeStateOf } from '../src/engine/mock/badges.ts';
import { ME } from '../src/engine/mock/rows.ts';
import type { BadgeHolderRow, BadgeRow, SubState } from '../src/engine/protocol.ts';
import { setLang } from '../src/shared/i18n.ts';
import { createSignal } from '../src/shared/signal.ts';
import { type BadgeEnv, badgeCard } from '../src/views/badges-card.ts';
import { badgeDetail, heldSections, personDetail } from '../src/views/badges-detail.ts';
import {
  type BadgeFeed,
  badgesQuery,
  isBadgeReference,
  isReference,
} from '../src/views/badges-feed.ts';
import { badgesView } from '../src/views/badges-view.ts';
import { other, person, setup } from './acts-fixture.ts';

const address = `30009:${other.pubkey}:brave`;
const row = (over: Partial<BadgeRow> = {}): BadgeRow => ({
  kind: 'badge',
  key: address,
  address,
  identifier: 'brave',
  issuer: other,
  naddr: 'naddr1brave',
  defined: true,
  name: 'Medal of Bravery',
  thumb: 'https://badges.test/brave-256.png',
  image: 'https://badges.test/brave.png',
  ...over,
});
const env = (scope: BadgeEnv['scope'] extends () => infer S ? S : never = 'recent') => {
  const { env } = setup();
  const c: BadgeEnv = { env, badge: vi.fn(), person: vi.fn(), scope: () => scope };
  return c;
};
const feed = (rows: (BadgeRow | BadgeHolderRow)[], state?: Partial<SubState>): BadgeFeed =>
  ({
    rows,
    state: { phase: 'done', relaysAsked: 1, relaysAnswered: 1, ...state },
    get badges() {
      return rows.filter((r): r is BadgeRow => r.kind === 'badge');
    },
    get holders() {
      return rows.filter((r): r is BadgeHolderRow => r.kind === 'badge-holder');
    },
  }) as unknown as BadgeFeed;

describe('Badges tab', () => {
  it('reads references without decoding them', () => {
    expect(isReference('npub1abc')).toBe(true);
    expect(isReference('nostr:naddr1xyz')).toBe(true);
    expect(isReference('a'.repeat(64))).toBe(true);
    expect(isReference('bravery')).toBe(false);
    expect(isBadgeReference(address)).toBe(true);
    expect(isBadgeReference('npub1abc')).toBe(false);
    expect(badgesQuery('', 'A'.repeat(64))).toEqual({ source: 'badges', pubkey: 'a'.repeat(64) });
    expect(badgesQuery('me', address)).toEqual({ source: 'badges', account: 'me', tag: address });
    expect(badgesQuery('', 'nostr:npub1abc')).toEqual({ source: 'badges', ref: 'npub1abc' });
    expect(badgesQuery('me', undefined, 'mine')).toEqual({
      source: 'badges',
      account: 'me',
      show: 'mine',
    });
  });

  it('draws a card with its name, issuer and how many in scope hold it', () => {
    setLang('en');
    const holders = [person('Carol', 'd'), person('Dave', 'e')];
    const card = badgeCard(
      row({ holders: 2, recent: holders, awardedAt: Date.now() - 3_600_000 }),
      env('following'),
    );
    expect(card.querySelector('.badge-title')?.textContent).toBe('Medal of Bravery');
    expect(card.querySelector('.badge-by')?.textContent).toContain('Issued by');
    expect(card.querySelector('.badge-meta > span:last-child')?.textContent).toBe(
      'Held by 2 you follow · 1h',
    );
    expect(card.querySelectorAll('.badge-face')).toHaveLength(2);
    expect(card.querySelector('img.badge-img')).not.toBeNull();
    const none = badgeCard(row({ holders: 0 }), env('recent'));
    expect(none.querySelector('.badge-meta')?.textContent).toBe('No awards seen yet');
  });

  it('marks a pinned badge without an award as unverified, never as earned', () => {
    setLang('en');
    const missing = badgeCard(row({ status: 'missing', pinned: 0 }), env('holder'));
    expect(missing.classList.contains('badge-missing')).toBe(true);
    expect(missing.querySelector('.badge.warn')?.textContent).toBe('Unverified');
    expect(missing.textContent).toContain('Award not found on your relays');
    const checking = badgeCard(row({ status: 'checking', pinned: 1 }), env('holder'));
    expect(checking.classList.contains('badge-missing')).toBe(false);
    expect(checking.textContent).toContain('Checking the award…');
  });

  it('falls back to a monogram when a badge has no picture', () => {
    const card = badgeCard(row({ thumb: undefined, image: undefined, name: 'zeal' }), env());
    const mono = card.querySelector('.badge-mono');
    expect(mono?.textContent).toBe('Z');
    expect(card.querySelector('img')).toBeNull();
    const unnamed = badgeCard(row({ name: undefined, thumb: undefined, image: undefined }), env());
    expect(unnamed.querySelector('.badge-title')?.textContent).toBe('brave');
  });

  it('puts pinned badges first and says how many claims were left out', () => {
    setLang('en');
    const rows = [
      row({ pinned: 0, status: 'verified' }),
      row({ key: 'b', address: 'b', status: 'verified' }),
    ];
    const nodes = heldSections(
      rows,
      env('holder'),
      'badges.empty.person',
      feed(rows, { badges: { refused: 2 } }),
    );
    const box = document.createElement('div');
    box.append(...nodes);
    expect([...box.querySelectorAll('h3')].map((h) => h.textContent)).toEqual([
      'On profile',
      'Also awarded',
    ]);
    expect(box.querySelector('.badge-refused')?.textContent).toContain('Left out: 2.');
    const empty = document.createElement('div');
    empty.append(...heldSections([], env('holder'), 'badges.empty.person', feed([])));
    expect(empty.textContent).toBe('No badges for this person were found on your relays.');
  });

  it('says a muted person’s badges are hidden instead of claiming none were found', () => {
    setLang('en');
    const nav = document.createElement('nav');
    const box = document.createElement('div');
    box.append(
      ...personDetail(feed([], { badges: { refused: 0, muted: true } }), env('holder'), nav, other),
    );
    expect(box.textContent).toContain('You muted this person, so their badges are not shown.');
    expect(box.textContent).not.toContain('were found');
    expect(box.querySelector('.badge-person')).not.toBeNull();
    setLang('ja');
    box.replaceChildren(
      ...personDetail(feed([], { badges: { refused: 0, muted: true } }), env('holder'), nav, other),
    );
    expect(box.textContent).toContain('ミュート');
    setLang('en');
  });

  it('meets protocol 34, the last engine without the badges source, with the unsupported line', () => {
    setLang('en');
    const { env: base } = setup();
    const el = document.createElement('div');
    const info = createSignal({ engine: 'worker', version: 34 });
    const dispose = badgesView.mount(el, {
      ...base,
      engine: { ...base.engine, info },
    } as typeof base);
    expect(el.textContent).toBe('This version of lava89 is too old to show badges.');
    dispose?.();
  });

  it('shows one badge with its holders and a copyable naddr', () => {
    setLang('en');
    const holder: BadgeHolderRow = {
      kind: 'badge-holder',
      key: 'holder:x',
      at: Date.now() - 86_400_000 * 2,
      person: person('Carol', 'd'),
      awardId: 'f'.repeat(64),
    };
    const c = env();
    const box = document.createElement('div');
    box.append(
      ...badgeDetail(
        feed([row({ holders: 1, description: 'For courage.' }), holder]),
        c,
        document.createElement('span'),
      ),
    );
    expect(box.querySelector('.badge-name')?.textContent).toBe('Medal of Bravery');
    expect(box.querySelector('img.badge-big')).not.toBeNull();
    expect(box.querySelector('.badge-desc')?.textContent).toBe('For courage.');
    expect(box.querySelector('.badge-facts')?.textContent).toBe('Held by 1 · Last awarded 2d');
    expect([...box.querySelectorAll('button.btn')].map((b) => b.textContent)).toEqual([
      'Copy naddr',
      'Issuer’s badges',
    ]);
    (box.querySelector('.badge-holder-open') as HTMLButtonElement).click();
    expect(c.person).toHaveBeenCalledWith(holder.person);
    const lone = document.createElement('div');
    lone.append(
      ...badgeDetail(
        feed([row({ defined: undefined, name: undefined, holders: 0 })]),
        c,
        document.createElement('span'),
      ),
    );
    expect(lone.textContent).toContain('Badge description not found on your relays');
    expect(lone.textContent).toContain('No award from the issuer was found on your relays.');
  });

  it('mock scopes match the engine: missing pins, refused claims, follows only', () => {
    const base = 1_800_000_000_000;
    const mine = badgeRows(base, { source: 'badges', show: 'mine', account: ME }) as BadgeRow[];
    expect(mine.filter((r) => r.pinned !== undefined).map((r) => r.status)).toEqual([
      'verified',
      'verified',
      'missing',
    ]);
    expect(badgeStateOf({ source: 'badges', show: 'mine', account: ME })).toEqual({
      badges: { refused: 1 },
    });
    const following = badgeRows(base, {
      source: 'badges',
      show: 'following',
      account: ME,
    }) as BadgeRow[];
    expect(following.every((r) => (r.holders ?? 0) > 0)).toBe(true);
    expect(badgeRows(base, { source: 'badges', show: 'following' })).toEqual([]);
    const one = badgeRows(base, { source: 'badges', ref: mine[0]!.naddr! });
    expect(one[0]?.kind).toBe('badge');
    expect(one.slice(1).every((r) => r.kind === 'badge-holder')).toBe(true);
  });
});
