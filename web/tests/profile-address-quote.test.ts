import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AddressQuote, Query, Quote } from '../src/engine/protocol.ts';
import { mergePublicRow } from '../src/engine/public-snapshot-model.ts';
import { PUBLIC_SNAPSHOT_FLUSH_MS } from '../src/engine/public-snapshots.ts';
import { linkedView } from '../src/shared/incoming-link.ts';
import { planFlow } from '../src/shared/reading-order.ts';
import { addressQuote } from '../src/views/note-address.ts';
import type { ViewEnv } from '../src/views/registry.ts';
import { harness, note } from './public-snapshots-support.ts';

const address = {
  kind: 'profile',
  bech32: 'naddr1fixture',
  coordinate: `0:${'b'.repeat(64)}:`,
  handle: 'fixture',
  summary: 'Public biography',
} satisfies AddressQuote;
const { pubkey, npub, name, profileId } = note().author;
const author = { pubkey, npub, name, profileId, nip05: 'person@example.test' };
const resolved = {
  id: '2'.repeat(64),
  address,
  author,
  state: 'ok',
  at: 2000,
  segments: [],
  media: [],
} satisfies Quote;

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
  document.body.replaceChildren();
});

it('activates the resolved card inside the Profile view, by click and by keyboard', () => {
  const open = vi.fn();
  const env = { open, settings: { get: () => ({ showSensitive: false }) } } as unknown as ViewEnv;
  const card = addressQuote(resolved, address, env);
  document.body.append(card);
  expect(card.textContent).toContain('Public biography');
  expect(card.textContent).toContain('person@example.test');
  card.click();
  card.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true }));
  expect(open.mock.calls).toEqual([
    ['profile', { pubkey: author.pubkey, title: author.name }, { split: false, background: false }],
    ['profile', { pubkey: author.pubkey, title: author.name }, { split: true, background: false }],
  ]);
});

it.each(['loading', 'missing', 'muted'] as const)(
  'gives a %s profile a non-actionable state',
  (state) => {
    const open = vi.fn();
    const env = { open } as unknown as ViewEnv;
    const card = addressQuote({ state, id: 'pending', address }, address, env);
    expect(card.textContent?.trim()).toBeTruthy();
    expect(card.textContent).not.toContain(address.summary);
    expect(card.getAttribute('role')).not.toBe('link');
    expect(card.querySelector('a, button')).toBeNull();
    card.click();
    expect(open).not.toHaveBeenCalled();
  },
);

it('uses the validated kind-0 address to route an inline reference to Profile', async () => {
  const act = vi.fn().mockResolvedValue({ ok: true, id: `0:${author.pubkey}:` });
  const report = vi.fn();
  await expect(linkedView({ act }, { route: 'a', ref: address.bech32 }, report)).resolves.toBe(
    'profile',
  );
  expect(act).toHaveBeenCalledWith({ a: 'link.check', route: 'a', ref: address.bech32 });
  expect(report).not.toHaveBeenCalled();
  const flow = planFlow(
    [
      {
        k: 'ref',
        bech32: address.bech32,
        text: 'profile',
        quote: { id: address.coordinate, address, state: 'loading' },
      },
    ],
    [{ ...resolved, place: 1 }],
  );
  expect(flow.pieces).toHaveLength(1);
});

const queries: Query[] = [{ source: 'global' }, { source: 'their-home', pubkey: 'a'.repeat(64) }];
it.each(queries)('captures and replays the same profile quote for $source', async (query) => {
  vi.useFakeTimers();
  const row = { ...note(), quotes: [resolved] };
  const live = harness();
  live.open(query);
  live.emit({ t: 'cache.policy', sub: 'one', allow: true });
  live.rows([row]);
  await vi.advanceTimersByTimeAsync(PUBLIC_SNAPSHOT_FLUSH_MS + 1);
  live.transport.close();

  const scoped = harness();
  scoped.transport.post({ t: 'open', sub: 'one', query });
  scoped.transport.post({ t: 'window', sub: 'one', anchor: { at: 1000 }, before: 0, after: 60 });
  await vi.advanceTimersByTimeAsync(0);
  expect(scoped.messages).toHaveLength(0);
  scoped.emit({ t: 'cache.policy', sub: 'one', allow: true });
  const scopedRow = {
    ...row,
    readingAt: 1000,
    quotes: [{ ...resolved, address: { ...address, summary: 'Scoped biography' } }],
  };
  scoped.rows([scopedRow]);
  await vi.advanceTimersByTimeAsync(PUBLIC_SNAPSHOT_FLUSH_MS + 1);
  expect(scoped.messages.at(-1)).toMatchObject({ t: 'rows', rows: [scopedRow] });
  scoped.transport.close();

  const replay = harness();
  replay.open(query);
  await vi.advanceTimersByTimeAsync(0);
  expect(replay.messages.at(-1)).toMatchObject({ t: 'rows', rows: [{ quotes: [resolved] }] });
  replay.transport.close();

  const scopedReplay = harness();
  scopedReplay.transport.post({ t: 'open', sub: 'one', query });
  scopedReplay.transport.post({
    t: 'window',
    sub: 'one',
    anchor: { at: 1000 },
    before: 0,
    after: 60,
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(scopedReplay.messages).toHaveLength(0);
  scopedReplay.transport.close();

  for (const state of ['muted', 'missing'] as const) {
    const terminal = {
      id: address.bech32,
      address: { kind: 'profile', bech32: address.bech32, coordinate: address.coordinate },
      state,
    } satisfies Quote;
    expect(mergePublicRow(row, { ...row, quotes: [terminal] })).toMatchObject({
      quotes: [terminal],
    });
  }
});
