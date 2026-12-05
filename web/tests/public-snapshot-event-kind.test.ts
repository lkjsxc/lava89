import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Anchor, FromEngine, NoteRow, Query } from '../src/engine/protocol.ts';
import { mergePublicRow } from '../src/engine/public-snapshot-model.ts';
import { readPublicSnapshot, snapshotIdentity } from '../src/engine/public-snapshot-store.ts';
import { PUBLIC_SNAPSHOT_FLUSH_MS } from '../src/engine/public-snapshots.ts';
import { harness, note } from './public-snapshots-support.ts';

const query: Query = { source: 'their-home', pubkey: 'a'.repeat(64) };
const identity = snapshotIdentity(query, 'en', true);
const napplet = {
  state: 'ok',
  id: '6'.repeat(64),
  author: note().author,
  at: 8000,
  segments: [],
  media: [],
  address: {
    bech32: 'naddr1napplettest',
    kind: 'napplet',
    title: 'Lamp',
    summary: 'Animated lamp',
  },
} as const;
const article: NoteRow = {
  ...note('1'.repeat(64)),
  eventKind: 30023,
  at: 20_000,
  quotes: [
    {
      state: 'ok',
      eventKind: 30030,
      id: '3'.repeat(64),
      author: note().author,
      at: 9000,
      segments: [{ k: 'text', text: 'A verified public emoji set' }],
      media: [],
    },
    napplet,
  ],
};
const older = note('2'.repeat(64));
const ordinary = [article, older];
const scopedOnly: NoteRow = {
  ...note('4'.repeat(64)),
  eventKind: 1063,
  at: 30_000,
  readingAt: 30_000,
  quotes: [
    {
      state: 'ok',
      eventKind: 30311,
      id: '5'.repeat(64),
      author: article.author,
      at: 25_000,
      segments: [{ k: 'text', text: 'A verified public live event' }],
      media: [],
    },
  ],
};
const scoped = [scopedOnly, { ...older, readingAt: 25_000 }, { ...article, readingAt: article.at }];
const updatedScoped: NoteRow = {
  ...scopedOnly,
  counts: {
    ...scopedOnly.counts,
    replies: 8,
    context: {
      lineage: 'fixture',
      generation: '2',
      token: 'scoped-update',
      restored: true,
      current: true,
    },
  },
};
const scopedPatch: FromEngine = {
  t: 'patch',
  sub: 'one',
  ops: [{ op: 'update', row: updatedScoped }],
};
const pivot: Anchor = { at: 10_000 };
const ordinaryAnchors: Anchor[] = ['top', { key: older.key }];
type Harness = ReturnType<typeof harness>;
let clients: Harness[] = [];

function client(): Harness {
  const h = harness();
  clients.push(h);
  return h;
}
const windowAt = (h: Harness, anchor: Anchor) =>
  h.transport.post({ t: 'window', sub: 'one', anchor, before: 0, after: 60 });
const openAt = (h: Harness, anchor: Anchor) => {
  h.transport.post({ t: 'open', sub: 'one', query });
  windowAt(h, anchor);
};
const allow = (h: Harness) => h.emit({ t: 'cache.policy', sub: 'one', allow: true });
const painted = (h: Harness) => h.messages.filter((message) => message.t === 'rows');

async function saveOrdinary(): Promise<void> {
  const first = client();
  openAt(first, 'top');
  allow(first);
  first.rows(ordinary);
  await vi.advanceTimersByTimeAsync(PUBLIC_SNAPSHOT_FLUSH_MS + 1);
  first.transport.close();
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  clients = [];
});
afterEach(() => {
  for (const h of clients) h.transport.close();
  vi.useRealTimers();
  localStorage.clear();
});

it.each(ordinaryAnchors)(
  'round-trips note and quote event kinds through an ordinary %j snapshot',
  async (anchor) => {
    await saveOrdinary();
    expect(readPublicSnapshot(identity, anchor)?.rows).toEqual(ordinary);

    const cold = client();
    openAt(cold, anchor);
    await vi.advanceTimersByTimeAsync(0);
    expect(painted(cold).map((message) => message.rows)).toEqual([ordinary]);
    expect(cold.messages).toContainEqual({
      t: 'state',
      sub: 'one',
      state: { phase: 'cache', relaysAsked: 0, relaysAnswered: 0 },
    });
  },
);

it('retains event kinds in scoped live rows and patches without capturing or replaying them', async () => {
  const h = client();
  openAt(h, pivot);
  allow(h);
  h.rows(scoped);
  h.emit(scopedPatch);
  expect(painted(h).map((message) => message.rows)).toEqual([scoped]);
  expect(h.messages.at(-1)).toEqual(scopedPatch);
  await vi.advanceTimersByTimeAsync(PUBLIC_SNAPSHOT_FLUSH_MS + 1);
  h.transport.close();

  for (const anchor of ordinaryAnchors) {
    expect(readPublicSnapshot(identity, anchor)).toBeUndefined();
    const cold = client();
    openAt(cold, anchor);
    await vi.advanceTimersByTimeAsync(0);
    expect(painted(cold)).toEqual([]);
    expect(cold.post.mock.calls.some(([message]) => message.t === 'cache.hold')).toBe(false);
  }
});

it('releases a held article thread when the live focus changes revision', async () => {
  const thread: Query = { source: 'thread', ref: 'naddr1discussion' };
  const first = { ...article, thread: { role: 'focus', depth: 0 } } as const;
  const second = { ...first, id: '5'.repeat(64), key: '5'.repeat(64) };
  const reply = { ...older, thread: { role: 'reply', depth: 1 } } as const;
  const nested = { ...reply, id: '6'.repeat(64), key: '6'.repeat(64) };
  const warm = client();
  warm.open(thread);
  allow(warm);
  warm.rows([first, reply, nested]);
  await vi.advanceTimersByTimeAsync(PUBLIC_SNAPSHOT_FLUSH_MS + 1);
  warm.transport.close();

  const cold = client();
  cold.open(thread);
  await vi.advanceTimersByTimeAsync(0);
  expect(painted(cold).at(-1)?.rows).toEqual([first, reply, nested]);
  allow(cold);
  cold.rows([first, reply]);
  cold.post.mockClear();
  cold.emit({
    t: 'patch',
    sub: 'one',
    ops: [
      { op: 'remove', key: first.key },
      { op: 'insert', before: reply.key, rows: [second] },
    ],
  });
  expect(painted(cold).at(-1)?.rows).toEqual([second, reply]);
  expect(cold.post).not.toHaveBeenCalled();
});

it('keeps ordinary kind metadata and order separate from scoped windows on the same query', async () => {
  await saveOrdinary();
  const h = client();
  openAt(h, { key: older.key });
  windowAt(h, pivot); // A scoped request cancels the queued ordinary cache paint.
  allow(h);
  await vi.advanceTimersByTimeAsync(0);
  expect(painted(h)).toEqual([]);

  h.rows(scoped);
  h.emit(scopedPatch);
  expect(painted(h).at(-1)?.rows).toEqual(scoped);
  expect(h.messages.at(-1)).toEqual(scopedPatch);
  await vi.advanceTimersByTimeAsync(PUBLIC_SNAPSHOT_FLUSH_MS + 1);
  windowAt(h, 'top');
  h.rows(scoped); // An in-flight scoped response must not replace the ordinary head.
  await vi.advanceTimersByTimeAsync(PUBLIC_SNAPSHOT_FLUSH_MS + 1);
  h.transport.close();

  for (const anchor of ordinaryAnchors) {
    expect(readPublicSnapshot(identity, anchor)?.rows).toEqual(ordinary);
    const cold = client();
    openAt(cold, anchor);
    await vi.advanceTimersByTimeAsync(0);
    expect(painted(cold).map((message) => message.rows)).toEqual([ordinary]);
    expect(painted(cold)[0]?.rows.some((row) => Object.hasOwn(row, 'readingAt'))).toBe(false);
  }
});

it('replays a custom feed head without capturing the view-scoped chronology', async () => {
  const custom: Query = {
    source: 'custom',
    customFeed: ['intersection', ['scope', 'follows'], ['kind', 1, 30023]],
    account: 'a'.repeat(64),
  };
  const ordinaryClient = client();
  ordinaryClient.open(custom);
  allow(ordinaryClient);
  ordinaryClient.rows(ordinary);
  await vi.advanceTimersByTimeAsync(PUBLIC_SNAPSHOT_FLUSH_MS + 1);
  ordinaryClient.transport.close();

  const timeClient = client();
  timeClient.transport.post({ t: 'open', sub: 'one', query: custom });
  windowAt(timeClient, pivot);
  await vi.advanceTimersByTimeAsync(0);
  expect(painted(timeClient)).toEqual([]);
  allow(timeClient);
  timeClient.rows(scoped);
  await vi.advanceTimersByTimeAsync(PUBLIC_SNAPSHOT_FLUSH_MS + 1);
  expect(painted(timeClient).at(-1)?.rows).toEqual(scoped);
  timeClient.transport.close();

  const replay = client();
  replay.open(custom);
  await vi.advanceTimersByTimeAsync(0);
  expect(painted(replay).at(-1)?.rows).toEqual(ordinary);
});

it('releases an older generic card when the engine recognizes its address as a napplet', () => {
  const cached: NoteRow = {
    ...article,
    quotes: [{ ...napplet, address: { ...napplet.address, kind: 'item' } }],
  };
  const next: NoteRow = {
    ...article,
    quotes: [
      { state: 'loading', id: napplet.id, author: napplet.author, address: napplet.address },
    ],
  };
  expect(mergePublicRow(cached, next)).toMatchObject({ quotes: next.quotes });
});

it('replays comment evidence without reusing an account-bound composer target', async () => {
  const comment: NoteRow = {
    ...note('8'.repeat(64)),
    eventKind: 1111,
    commentContext: {
      root: {
        identity: { type: 'address', value: `30023:${article.author.pubkey}:fixture` },
        evidence: 'validated',
        resolvedId: article.id,
      },
      parent: {
        identity: { type: 'event', value: '9'.repeat(64) },
        evidence: 'unresolved',
        resolvedId: null,
      },
      parentVersion: null,
    },
    replyCapability: {
      mode: 'comment',
      target: { parentId: '8'.repeat(64), contextToken: 'worker-context' },
    },
  };
  const { replyCapability: _, ...cacheComment } = comment;
  const ordinaryClient = client();
  openAt(ordinaryClient, 'top');
  allow(ordinaryClient);
  ordinaryClient.rows([article, comment]);
  await vi.advanceTimersByTimeAsync(PUBLIC_SNAPSHOT_FLUSH_MS + 1);
  ordinaryClient.transport.close();
  expect(readPublicSnapshot(identity, 'top')?.rows).toEqual([article, cacheComment]);

  const scopeClient = client();
  openAt(scopeClient, pivot);
  allow(scopeClient);
  await vi.advanceTimersByTimeAsync(0);
  expect(painted(scopeClient)).toEqual([]);
  scopeClient.rows([{ ...comment, readingAt: 30_000 }]);
  await vi.advanceTimersByTimeAsync(PUBLIC_SNAPSHOT_FLUSH_MS + 1);
  expect(painted(scopeClient).at(-1)?.rows).toEqual([{ ...comment, readingAt: 30_000 }]);

  const replay = client();
  openAt(replay, 'top');
  await vi.advanceTimersByTimeAsync(0);
  expect(painted(replay).at(-1)?.rows).toEqual([article, cacheComment]);
});
