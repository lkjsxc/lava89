import { describe, expect, it } from 'vitest';
import { mockTabLink } from '../src/engine/mock/tab-link.ts';
import {
  isOwnTab,
  isPublicTab,
  ownTabKinds,
  tabLinkResult,
  tabShareLink,
} from '../src/shared/tab-link.ts';
import { filterQuery } from '../src/views/filter-bar.ts';
import { VIEWS } from '../src/views/registry.ts';

const author = '79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
const filter = {
  text: '日本 "nostr" has:image',
  replies: false,
  reposts: false,
  media: 'only' as const,
  start: '2024-02-29',
  end: 1740787200,
  people: ['alice', 'bob'],
};
const decode = (url: string | undefined) => {
  if (!url) throw new Error('No link');
  const { pathname, search } = new URL(url);
  return tabLinkResult(mockTabLink(pathname + search).id);
};
// Owner, 2026-12-04: almost any tab can be shared. A new tab that says it can but has no address fails here.
it('gives every tab that says it can be shared an address of its own', () => {
  for (const v of VIEWS)
    if (v.share === 'own') expect(isOwnTab(v.id), v.id).toBe(true);
    else if (v.share === 'public') expect(v.id === 'home' || isPublicTab(v.id), v.id).toBe(true);
});

describe('portable public tabs', () => {
  it('round trips the All relays address to Stats with only its destination', () => {
    const href = tabShareLink('stats', { page: 'relays' }, author);
    expect(href).toBe('https://lava89.lkjsxc.com/t/relays');
    const expected = { kind: 'stats', state: { page: 'relays' } };
    expect(decode(href)).toEqual(expected);
    expect(decode(`${href}?page=signer&title=sender`)).toEqual(expected);
  });
  it('uses exact inclusive seconds and author constraints together', () => {
    const result = decode(
      tabShareLink('global', { filter: { start: 0, end: 1740787200, people: ['alice'] } }, author),
    );
    expect(result?.state.filter).toEqual({
      start: 0,
      end: 1740787200,
      people: ['alice'],
      open: true,
    });
    expect(filterQuery(result!.state.filter!)).toEqual({
      since: 0,
      until: 1740787200999,
      from: ['alice'],
    });
  });

  it('round trips public filters and maps Home to the sharer', () => {
    for (const kind of ['home', 'their-home', 'global', 'relay', 'hashtag', 'search']) {
      const state = {
        pubkey: author,
        relay: 'wss://relay.example/',
        tag: '日本',
        text: filter.text,
        filter,
      };
      const decoded = decode(tabShareLink(kind, state, author));
      expect(decoded?.kind).toBe(kind === 'home' ? 'their-home' : kind);
      const { text, ...rest } = filter;
      expect(decoded?.state.filter).toEqual({
        ...(kind === 'search' ? rest : filter),
        open: true,
      });
      if (kind === 'search') expect(decoded?.state.text).toBe(text);
      if (kind === 'home') expect(decoded?.state.pubkey).toBe(author);
    }
    expect(decode(tabShareLink('global', {}, author))).toEqual({ kind: 'global', state: {} });
  });

  it('excludes sender state from recipient-local links; warns about unrecognized filters', () => {
    const state = {
      filter: { ...filter, news: true, dates: { start: 'draft' }, shown: true },
      title: 'Private',
      pos: { key: 'private' },
    };
    expect(tabShareLink('global', state, author)).not.toMatch(
      /news|dates|shown|draft|Private|private/,
    );
    for (const kind of ownTabKinds) {
      const href = tabShareLink(kind, state, author);
      expect(href).toBe(`https://lava89.lkjsxc.com/t/${kind}`);
      expect(decode(href)).toEqual({ kind, state: {} });
      expect(
        tabLinkResult(mockTabLink(`/t/${kind}?id=secret&draft=private&author=sender`).id),
      ).toEqual({ kind, state: {} });
    }
    for (const kind of ['zap', 'message', 'old-message', 'new']) {
      expect(tabShareLink(kind, state, author)).toBeUndefined();
      expect(mockTabLink(`/t/${kind}`).ok).toBe(false);
    }
    expect(decode(tabShareLink('thread', { id: author }, author))).toEqual({
      kind: 'thread',
      state: { id: author },
    });
    expect(decode(tabShareLink('profile', { pubkey: author }, author))).toEqual({
      kind: 'profile',
      state: { pubkey: author },
    });
    expect(decode(tabShareLink('napplet', { id: 'clock' }, author))).toEqual({
      kind: 'napplet',
      state: { id: 'clock' },
    });
    expect(
      decode(tabShareLink('rhythm', { pubkey: author, title: 'x' } as object, author)),
    ).toEqual({
      kind: 'rhythm',
      state: { pubkey: author },
    });
    for (const [kind, k, field, saved] of [
      ['stream', 30311, 'id', 'id'],
      ['calendar-event', 31923, 'ref', 'ref'],
      ['follow-pack', 39089, 'address', 'address'],
    ] as const) {
      const address = `${k}:${author}:朝の会`;
      expect(decode(tabShareLink(kind, { [saved]: address }, author))).toEqual({
        kind,
        state: { [field]: address },
      });
      expect(tabShareLink(kind, { [saved]: `1:${author}:x` }, author)).toBeUndefined();
      expect(mockTabLink(`/t/${kind}?address=1:${author}:x`).ok).toBe(false);
    }
    expect(tabShareLink('home', {}, '')).toBeUndefined();
    expect(mockTabLink('/t/their-home?person=bad').ok).toBe(false);
    expect(mockTabLink('/t/relay?relay=wss%3A%2F%2Fuser%3Apass%40relay.example').ok).toBe(false);
    expect(
      tabLinkResult(mockTabLink('/t/global?future=1&media=new&reposts=0&from=2025-02-29').id),
    ).toEqual({
      kind: 'global',
      state: { unsupportedFilters: true, filter: { reposts: false, open: true } },
    });
  });
});
