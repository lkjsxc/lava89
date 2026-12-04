import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { NoteRow, Query, Quote } from '../src/engine/protocol.ts';
import { invalidatePublicRow } from '../src/engine/public-snapshot-reconcile.ts';
import { PUBLIC_SNAPSHOT_FLUSH_MS } from '../src/engine/public-snapshots.ts';
import { harness, note } from './public-snapshots-support.ts';

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

const ready: Quote = {
  state: 'ok',
  id: '2'.repeat(64),
  address: { bech32: 'naddr1article', kind: 'article', title: 'A walk' },
  author: note().author,
  at: 1000,
  segments: [],
  media: [],
};
const missing: Quote = {
  state: 'missing',
  id: 'naddr1missing',
  address: { bech32: 'naddr1missing', kind: 'list' },
};
const row: NoteRow = { ...note(), quotes: [ready, missing] };
const queries: Query[] = [
  { source: 'global' },
  { source: 'their-home', pubkey: row.author.pubkey },
];

it.each(queries)(
  'replays address cards in order for $source while lookup resumes',
  async (query) => {
    const first = harness();
    first.open(query);
    first.emit({ t: 'cache.policy', sub: 'one', allow: true });
    first.rows([row]);
    await vi.advanceTimersByTimeAsync(PUBLIC_SNAPSHOT_FLUSH_MS + 1);
    first.transport.close();

    const replay = harness();
    replay.open(query);
    await vi.advanceTimersByTimeAsync(0);
    expect(replay.messages).toContainEqual(
      expect.objectContaining({
        t: 'rows',
        rows: [expect.objectContaining({ quotes: [ready, missing] })],
      }),
    );
    replay.emit({ t: 'cache.policy', sub: 'one', allow: true });
    const address = { bech32: 'naddr1article', kind: 'article' } as const;
    replay.rows([{ ...row, quotes: [{ id: address.bech32, state: 'loading', address }, missing] }]);
    expect(replay.messages.at(-1)).toMatchObject({ rows: [{ quotes: [ready, missing] }] });
    replay.transport.close();
  },
);

it('preserves the pointer and drops covered details after verified deletion', () => {
  const result = invalidatePublicRow(row, {
    keys: new Set(),
    profiles: new Set(),
    quotes: new Set([ready.id]),
  });
  expect(result).toMatchObject({
    quotes: [
      { id: ready.id, state: 'deleted', address: { bech32: 'naddr1article', kind: 'article' } },
      missing,
    ],
  });
  expect(result.kind === 'note' && result.quotes[0]?.address?.title).toBeUndefined();
});
