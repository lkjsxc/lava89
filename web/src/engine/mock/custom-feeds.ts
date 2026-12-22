import { kv } from '../../shared/storage.ts';
import type { Action, Author, CustomFeed, PublishedCustomFeed, Query } from '../protocol.ts';
import { byHandle, byRef, isMockProfileRef } from './people.ts';
import type { Entry } from './query.ts';
import { mockTabLink } from './tab-link.ts';
import type { MNote, World } from './world.ts';

const KEY = 'mock-custom-feeds';
type MockFeed = PublishedCustomFeed & { id: string; author: Author; at: number };

/** Reached only by its address (the `custom-relays` scene): 21 relay rules, past the feed's 20 planner routes. */
export const MANY_RELAYS_FEED = `naddr1${'q'.repeat(60)}manyrelays`;
const fixtures = (): MockFeed[] => [
  {
    title: 'Many relays',
    json: JSON.stringify([
      'union',
      ...Array.from({ length: 21 }, (_, i) => ['relay', `wss://r${i}.example/`]),
    ]),
    identifier: 'many-relays',
    address: MANY_RELAYS_FEED,
    id: '7'.repeat(64),
    author: byHandle('sam').author,
    at: 1_700_000_000_000,
  },
];
const saved = (): MockFeed[] => {
  const value = kv.get(KEY);
  return Array.isArray(value) ? value : [];
};
const stored = (): MockFeed[] => [...saved(), ...fixtures()];

const mockFeedAddress = (reference: string): string | undefined => {
  const feed = stored().find((feed) => feed.address === reference);
  return feed && `31890:${feed.author.pubkey}:${feed.identifier}`;
};

export function mockCheckLink(link: Extract<Action, { a: 'link.check' }>): {
  ok: boolean;
  id?: string;
} {
  const { ref, route } = link;
  if (route === 't') return mockTabLink(ref);
  if (route === 'p') {
    const id = byRef(ref)?.author.pubkey;
    return { ok: !!id || isMockProfileRef(ref), id };
  }
  if (route === 'a') {
    const id = mockFeedAddress(ref);
    return { ok: !!id, id };
  }
  return { ok: /^note1[0-9a-f]{58}$/.test(ref) };
}

export function mockPublishFeed(
  title: string,
  expression: CustomFeed,
  identifier: string,
  author: Author,
  at: number,
): string {
  const id = crypto.randomUUID().replaceAll('-', '').repeat(2);
  const address = `naddr1${id}`;
  const next = saved().filter(
    (feed) => feed.identifier !== identifier || feed.author.pubkey !== author.pubkey,
  );
  kv.set(
    KEY,
    [
      { title, json: JSON.stringify(expression), identifier, address, id, author, at },
      ...next,
    ].slice(0, 100),
  );
  return id;
}

export function mockCustomCatalog(query: Query): Entry[] {
  return stored()
    .filter((row) =>
      query.ref
        ? row.address === query.ref
        : query.id
          ? row.id === query.id
          : row.author.pubkey === query.account,
    )
    .map(({ id, author, at, ...customFeed }) => ({
      key: id,
      row: () => ({
        kind: 'note',
        key: id,
        id,
        bech32: '',
        author,
        at,
        eventKind: 31890,
        customFeed,
        counts: { replies: 0, reposts: 0, reactions: 0, zaps: 0, partial: false },
        mine: { reposted: false, bookmarked: false, own: false },
        segments: [],
        media: [],
        quotes: [],
        reactions: [],
      }),
    }));
}

export function mockCustomMatch(world: World, query: Query, note: MNote): boolean {
  const test = (value: unknown): boolean | undefined => {
    if (!Array.isArray(value)) return;
    const [type, ...args] = value;
    switch (type) {
      case 'global':
        return true;
      case 'union':
        return args.some((child) => test(child) === true);
      case 'intersection':
        return (
          args.length > 0 &&
          args.some((child) => test(child) === true) &&
          !args.some((child) => test(child) === false)
        );
      case 'difference':
        return test(args[0]) === true && !args.slice(1).some((child) => test(child) === true);
      case 'kind':
        return args.includes(note.eventKind ?? (note.channel ? 42 : 1));
      case 'scope':
        return args.some(
          (scope) =>
            (scope === 'self' && note.by.author.pubkey === query.account) ||
            (scope === 'follows' &&
              !!query.account &&
              world.state.following.has(note.by.author.pubkey)),
        );
      case 'author':
        return args.includes(note.by.author.pubkey);
      case 'id':
        return args.includes(note.id);
      case 'tag':
        return args[0] === '#t'
          ? note.segments.some(
              (segment) => segment.k === 'hashtag' && args.slice(1).includes(segment.tag),
            )
          : false;
      case 'search':
        return args.some(
          (word) =>
            typeof word === 'string' &&
            word
              .toLowerCase()
              .split(/\s+/)
              .every((token) => note.text.toLowerCase().includes(token)),
        );
      default:
        return undefined;
    }
  };
  return test(query.customFeed) === true;
}

/** As the planner refuses it (`relays`): more distinct explicit relays across the whole feed than its 20 routes. */
export function mockCustomNotices(query: Query): { customFeedNotices?: string[] } {
  if (query.source !== 'custom') return {};
  const relays = new Set<string>();
  const walk = (value: unknown): void => {
    if (!Array.isArray(value)) return;
    if (value[0] === 'relay')
      for (const url of value.slice(1))
        if (typeof url === 'string') relays.add(url.trim().toLowerCase().replace(/\/+$/, ''));
    for (const child of value.slice(1)) walk(child);
  };
  walk(query.customFeed);
  return relays.size > 20 ? { customFeedNotices: ['relays'] } : {};
}
