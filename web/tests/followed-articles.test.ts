import { afterEach, expect, it, vi } from 'vitest';
import { createEngine } from '../src/engine/client.ts';
import { createMockEngine } from '../src/engine/mock/engine.ts';
import { byHandle, SELF } from '../src/engine/mock/people.ts';
import { select } from '../src/engine/mock/query.ts';
import { createWorld } from '../src/engine/mock/world.ts';
import type { FromEngine, NoteRow, Query, ToEngine } from '../src/engine/protocol.ts';
import { readPublicSnapshot, snapshotIdentity } from '../src/engine/public-snapshot-store.ts';
import { harness } from './public-snapshots-support.ts';

const query: Query = { source: 'home', show: 'articles', account: SELF.author.pubkey };
afterEach(() => vi.useRealTimers());

it('passes the followed article query and keyed windows through the client API', () => {
  const sent: ToEngine[] = [];
  const client = createEngine({
    post: (message) => void sent.push(message),
    listen() {},
    close() {},
  });
  const sub = client.open(query, { rows() {}, patch() {} });
  sub.window({ key: 'tail' }, 0, 2);
  sub.visible(false);
  sub.close();
  expect(sent).toContainEqual({ t: 'open', sub: sub.id, query });
  expect(sent).toContainEqual({
    t: 'window',
    sub: sub.id,
    anchor: { key: 'tail' },
    before: 0,
    after: 2,
  });
  expect(sent).toContainEqual({ t: 'close', sub: sub.id });
  client.dispose();
});

it('the mock serves distinct followed-author articles in ordinary feed windows', () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_800_000_000_000);
  const messages: FromEngine[] = [];
  const mock = createMockEngine((m) => messages.push(structuredClone(m)));
  mock.handle({
    t: 'configure',
    config: { language: 'en', heuristics: false, prefetch: false, mock: { live: false } },
  });
  vi.advanceTimersByTime(10);
  mock.handle({ t: 'open', sub: 'articles', query });
  mock.handle({ t: 'window', sub: 'articles', anchor: 'top', before: 0, after: 2 });
  const rows = () =>
    messages
      .filter(
        (m): m is Extract<FromEngine, { t: 'rows' }> => m.t === 'rows' && m.sub === 'articles',
      )
      .at(-1)?.rows ?? [];
  const first = rows();
  expect(first).toHaveLength(2);
  expect(
    first.every(
      (r) => r.kind === 'note' && r.eventKind === 30023 && r.author.pubkey !== query.account,
    ),
  ).toBe(true);
  mock.handle({
    t: 'window',
    sub: 'articles',
    anchor: { key: first[1]!.key },
    before: 0,
    after: 2,
  });
  const second = rows();
  expect(second).toHaveLength(2);
  expect(second[0]!.key).toBe(first[1]!.key);
  expect(new Set([...first, ...second].map((r) => r.key)).size).toBe(3);
  mock.dispose();
});

it('mock replaces an address revision, ignores stale revisions, removes and covers articles', () => {
  const w = createWorld(1_800_000_000_000);
  const initial = select(w, query, SELF.author.pubkey);
  const old = w.byId.get(initial[0]!.key)!;
  const others = initial.slice(1).map((entry) => entry.key);
  const newest = w.arrive(old.by, 'updated', old.at + 1000, {
    eventKind: 30023,
    article: { ...old.article!, title: 'Updated' },
  });
  w.arrive(old.by, 'stale', old.at - 1000, { eventKind: 30023, article: old.article });
  expect(select(w, query, SELF.author.pubkey).map((entry) => entry.key)).toEqual([
    newest.id,
    ...others,
  ]);
  expect(w.byId.has(old.id)).toBe(false);
  w.remove(newest.id);
  expect(select(w, query, SELF.author.pubkey).map((entry) => entry.key)).toEqual(others);
  w.state.mutes.push({ k: 'person', pubkey: byHandle('kenji').author.pubkey });
  const covered = select(w, query, SELF.author.pubkey).map((entry) => entry.row());
  expect(covered).toContainEqual(
    expect.objectContaining({ hidden: expect.objectContaining({ reason: 'muted-person' }) }),
  );
  expect(select(w, query, '')).toEqual([]);
});

it('captures and replays ordinary article rows, not time-pivot rows, separately from ordinary Home', async () => {
  vi.useFakeTimers();
  localStorage.clear();
  const w = createWorld(1_800_000_000_000);
  const rows = select(w, query, SELF.author.pubkey)
    .map((entry) => entry.row())
    .filter((row): row is NoteRow => row.kind === 'note')
    .slice(0, 20); // a window; the fixture holds more than the snapshot keeps
  const identity = snapshotIdentity(query, 'en', true);
  const first = harness();
  first.open(query);
  first.emit({ t: 'cache.policy', sub: 'one', allow: true });
  first.rows(rows);
  await vi.advanceTimersByTimeAsync(201);
  first.transport.post({
    t: 'window',
    sub: 'one',
    anchor: { at: rows[0]!.at },
    before: 0,
    after: 2,
  });
  first.rows(rows.map((row) => ({ ...row, readingAt: row.at })));
  await vi.advanceTimersByTimeAsync(201);
  first.transport.close();
  expect(readPublicSnapshot(identity, 'top')?.rows.map((row) => row.key)).toEqual(
    rows.map((row) => row.key),
  );
  expect(
    readPublicSnapshot(
      snapshotIdentity({ source: 'home', account: query.account }, 'en', true),
      'top',
    ),
  ).toBeUndefined();
  const cold = harness();
  cold.open(query);
  await vi.advanceTimersByTimeAsync(0);
  expect(cold.messages.find((m) => m.t === 'rows')?.rows.map((row) => row.key)).toEqual(
    rows.map((row) => row.key),
  );
  cold.transport.close();
  localStorage.clear();
});
