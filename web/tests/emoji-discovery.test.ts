import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { emojiSetQuery, filterEmojiSets, isEmojiDiscoveryRow } from '../src/engine/emoji-sets.ts';
import { MOCK_EXTRA_ADDRESS } from '../src/engine/mock/emoji-discovery.ts';
import { createMockEngine, type MockEngine } from '../src/engine/mock/engine.ts';
import { SELF } from '../src/engine/mock/people.ts';
import { applyOps } from '../src/engine/ops.ts';
import type { FromEngine, Query, Row } from '../src/engine/protocol.ts';

let engine: MockEngine;
let out: FromEngine[];
const account = SELF.author.pubkey;
const open = (sub: string, query: Query) => {
  engine.handle({ t: 'open', sub, query });
  engine.handle({ t: 'window', sub, anchor: 'top', before: 0, after: 100 });
};
const rows = (sub: string): Row[] => {
  let result: Row[] = [];
  for (const m of out) {
    if (m.t === 'rows' && m.sub === sub) result = [...m.rows];
    if (m.t === 'patch' && m.sub === sub) result = applyOps(result, m.ops);
  }
  return result;
};
const catalog = (sub: string) => rows(sub).filter(isEmojiDiscoveryRow);
beforeEach(() => {
  vi.useFakeTimers();
  out = [];
  engine = createMockEngine((m) => out.push(structuredClone(m)));
  engine.handle({
    t: 'configure',
    config: { language: 'en', heuristics: true, prefetch: true, mock: { live: false } },
  });
  vi.advanceTimersByTime(100);
});
afterEach(() => {
  engine.dispose();
  vi.useRealTimers();
});
it('discovers, searches, opens by naddr and updates existing picker and discovery subscriptions', () => {
  open('catalog', emojiSetQuery(account));
  open('picker', { source: 'emoji', account });
  const initial = catalog('catalog');
  const cats = initial.find((r) => r.address === MOCK_EXTRA_ADDRESS)!;
  expect(initial).toHaveLength(5);
  expect(cats.saved).toBe(false);
  expect(filterEmojiSets(initial, 'CATS :CAT-WAVE:')).toEqual([cats]);
  expect(filterEmojiSets(initial, cats.author.pubkey)).toHaveLength(2);
  open('detail', emojiSetQuery(account, cats.naddr!));
  expect(catalog('detail')).toEqual([cats]);
  for (const on of [true, false]) {
    engine.handle({
      t: 'act',
      req: `save-${on}`,
      action: { a: 'emoji.edit', as: account, change: { type: 'set', reference: cats.naddr! }, on },
    });
    vi.advanceTimersByTime(3000);
    expect(out.find((m) => m.t === 'result' && m.req === `save-${on}`)).toMatchObject({ ok: true });
    expect(catalog('catalog').find((r) => r.address === cats.address)?.saved).toBe(on);
    expect(catalog('detail')[0]?.saved).toBe(on);
    expect(rows('picker').some((r) => r.kind === 'emoji' && r.source === cats.address)).toBe(on);
  }
  open('visitor', emojiSetQuery());
  expect(catalog('visitor').every((r) => !r.saved)).toBe(true);
  open('missing', emojiSetQuery(account, `30030:${account}:missing`));
  expect(rows('missing')).toEqual([]);
});

it('scopes discovery and mutates the same catalog used by the picker', () => {
  open('mine', emojiSetQuery(account, undefined, { type: 'mine' }));
  open('following', emojiSetQuery(account, undefined, { type: 'following' }));
  open('signed-out', emojiSetQuery(undefined, undefined, { type: 'following' }));
  const creator = catalog('following').find((r) => r.address === MOCK_EXTRA_ADDRESS)!.author.pubkey;
  open('author', emojiSetQuery(account, undefined, { type: 'author', pubkey: creator }));
  expect(catalog('mine').every((r) => r.author.pubkey === account)).toBe(true);
  expect(catalog('following')).toHaveLength(2);
  expect(catalog('author')).toHaveLength(2);
  expect(catalog('signed-out')).toEqual([]);
  open('picker', { source: 'emoji', account });
  const address = `30030:${account}:new-home`;
  open('new-detail', emojiSetQuery(account, address));
  const act = (
    req: string,
    action: Extract<import('../src/engine/protocol.ts').ToEngine, { t: 'act' }>['action'],
  ) => {
    engine.handle({ t: 'act', req, action });
    vi.advanceTimersByTime(3000);
    expect(out.find((m) => m.t === 'result' && m.req === req)).toMatchObject({ ok: true });
  };
  const draft = {
    identifier: 'new-home',
    title: 'New',
    emojis: [{ code: 'new-cat', url: 'https://images.test/new.png' }],
  };
  act('new-set', { a: 'emoji.set', as: account, change: { type: 'save', draft } });
  expect(catalog('mine').find((r) => r.address === address)?.saved).toBe(false);
  expect(catalog('new-detail')[0]?.title).toBe('New');
  act('save-set', {
    a: 'emoji.edit',
    as: account,
    change: { type: 'set', reference: address },
    on: true,
  });
  expect(rows('picker').some((r) => r.kind === 'emoji' && r.source === address)).toBe(true);
  act('edit-set', {
    a: 'emoji.set',
    as: account,
    change: { type: 'save', draft: { ...draft, title: 'Edited' } },
  });
  expect(catalog('new-detail')[0]?.title).toBe('Edited');
  act('delete-set', {
    a: 'emoji.set',
    as: account,
    change: { type: 'delete', reference: address },
  });
  act('remove-set', {
    a: 'emoji.edit',
    as: account,
    change: { type: 'set', reference: address },
    on: false,
  });
  expect(catalog('new-detail')).toEqual([]);
  expect(rows('picker').some((r) => r.kind === 'emoji' && r.source === address)).toBe(false);
});
