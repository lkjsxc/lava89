import { describe, expect, it } from 'vitest';
import { mockTabLink } from '../src/engine/mock/tab-link.ts';
import { tabLinkResult, tabShareLink } from '../src/shared/tab-link.ts';

const author = '79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
const filter = {
  text: '日本 "nostr" has:image',
  replies: false,
  reposts: false,
  media: 'only' as const,
  start: '2024-02-29',
  end: '2025-03-01',
  people: ['alice', 'bob'],
};
const decode = (url: string | undefined) => {
  if (!url) throw new Error('No link');
  const { pathname, search } = new URL(url);
  return tabLinkResult(mockTabLink(pathname + search).id);
};
describe('portable public tabs', () => {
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

  it('excludes local state and private views; warns about unrecognized filters', () => {
    const state = {
      filter: { ...filter, news: true, dates: { start: 'draft' }, shown: true },
      title: 'Private',
      pos: { key: 'private' },
    };
    expect(tabShareLink('global', state, author)).not.toMatch(
      /news|dates|shown|draft|Private|private/,
    );
    for (const kind of [
      'notifications',
      'messages',
      'wallet',
      'account',
      'settings',
      'compose',
      'write',
      'bookmarks',
      'activity',
    ])
      expect(tabShareLink(kind, {}, author)).toBeUndefined();
    expect(tabShareLink('home', {}, '')).toBeUndefined();
    expect(mockTabLink('/t/their-home?person=bad').ok).toBe(false);
    expect(mockTabLink('/t/relay?relay=wss%3A%2F%2Fuser%3Apass%40relay.example').ok).toBe(false);
    expect(
      tabLinkResult(mockTabLink('/t/global?future=1&media=new&reposts=0&start=2025-02-29').id),
    ).toEqual({
      kind: 'global',
      state: { unsupportedFilters: true, filter: { reposts: false, open: true } },
    });
  });
});
