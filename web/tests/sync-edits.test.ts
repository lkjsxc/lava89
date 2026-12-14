import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { QUIET_MS } from '../src/engine/record-sync.ts';
import { key, load } from '../src/engine/record-sync-meta.ts';
import { kv } from '../src/shared/storage.ts';
import { account, page, record, tag } from './sync-page.ts';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(100_000);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  localStorage.clear();
  sessionStorage.clear();
});
async function started() {
  const p = page(true);
  await p.reply(p.requests[0]!.req, 'ok', record(90, 'base'));
  return p;
}
it.each(['a'.repeat(32769), '窓'.repeat(12000)])(
  'keeps a transport-ineligible snapshot locally after restart %#',
  async (value) => {
    const a = await started();
    a.edit(value);
    a.sync.dispose();
    const b = page(true);
    try {
      expect(b.value().length).toBe(value.length);
      await b.reply(b.requests[0]!.req, 'ok', record(120, 'relay'));
      await vi.advanceTimersByTimeAsync(QUIET_MS);
      expect(b.value() === value).toBe(true);
      expect(b.requests).toHaveLength(1);
      expect(load(account, tag).at).toBe(120);
    } finally {
      b.sync.dispose();
    }
  },
);

it('recovers a whole edit after the primary journal write fails', async () => {
  const a = await started();
  const set = Storage.prototype.setItem;
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k, v) {
    if (k === 'lkjstr:' + key(account, tag)) throw new Error('quota');
    set.call(this, k, v);
  });
  a.edit('complete');
  a.sync.dispose();
  vi.restoreAllMocks();
  // Discard the per-document storage fallback, as a reload does.
  const raw = localStorage.getItem('lkjstr:' + key(account, tag));
  kv.remove(key(account, tag));
  if (raw) localStorage.setItem('lkjstr:' + key(account, tag), raw);
  const b = page(true);
  try {
    expect(b.value()).toBe('complete');
  } finally {
    b.sync.dispose();
  }
});

it.each(['A', 'B'])('fences a delayed A completion after A to B to %s', async (last) => {
  const a = await started();
  a.edit('A');
  await vi.advanceTimersByTimeAsync(QUIET_MS);
  const sent = a.requests.at(-1)!;
  a.edit('B');
  a.edit(last);
  a.client.retry();
  await a.reply(a.requests.at(-1)!.req, 'ok', record(95, last));
  await a.reply(sent.req, 'ok', record(165, 'A'));
  a.sync.dispose();
  const b = page(true);
  try {
    expect(b.value()).toBe(last);
    expect(load(account, tag)).toMatchObject({ at: 165, pending: JSON.stringify(last) });
    await b.reply(b.requests[0]!.req, 'ok', record(170, 'older proposal'));
    await vi.advanceTimersByTimeAsync(QUIET_MS);
    expect(b.requests.at(-1)!.operation).toMatchObject({
      op: 'write',
      content: last,
      after: { at: 170 },
    });
  } finally {
    b.sync.dispose();
  }
});

it('keeps a bound edit during suspension with its original account', async () => {
  const a = await started();
  a.sync.suspend();
  a.edit('paused');
  a.sync.session('b'.repeat(64), true);
  expect(load('b'.repeat(64), tag).pending).toBeUndefined();
  a.sync.session(account, true);
  try {
    expect(a.value()).toBe('paused');
  } finally {
    a.sync.dispose();
  }
});
it('lets a surviving page resume a sibling edit when it exits during debounce', async () => {
  const a = await started();
  const b = await started();
  b.edit('survive');
  a.observe('survive');
  b.sync.dispose();
  try {
    await vi.advanceTimersByTimeAsync(QUIET_MS);
    expect(a.requests.at(-1)!.operation).toMatchObject({ op: 'write', content: 'survive' });
  } finally {
    a.sync.dispose();
  }
});
it('retries a partial read without applying the partial snapshot', async () => {
  const a = await started();
  try {
    a.client.retry();
    await a.reply(a.requests.at(-1)!.req, 'offline', record(120, 'partial'));
    expect(a.value()).toBe('base');
    await vi.advanceTimersByTimeAsync(5000);
    expect(a.requests).toHaveLength(3);
    await a.reply(a.requests.at(-1)!.req, 'ok', record(125, 'complete'));
    expect(a.value()).toBe('complete');
  } finally {
    a.sync.dispose();
  }
});

it('uses the signed floor after cancellation and restart without claiming acceptance', async () => {
  const a = await started();
  a.edit('proposal');
  await vi.advanceTimersByTimeAsync(QUIET_MS);
  const req = a.requests.at(-1)!.req;
  const { at, id } = record(180, 'proposal');
  a.client.receive({ t: 'sync.proposed', req, at, id });
  expect(a.checkpoints).toEqual([{ t: 'sync.persisted', req, id, saved: true }]);
  a.edit('durable');
  a.sync.dispose();
  const b = page(true);
  try {
    expect(load(account, tag)).toMatchObject({
      at: 90,
      pending: '"durable"',
      proposal: { at, id },
    });
    await b.reply(b.requests[0]!.req, 'ok', record(120, 'older'));
    await vi.advanceTimersByTimeAsync(QUIET_MS);
    expect(b.requests.at(-1)!.operation).toMatchObject({
      op: 'write',
      content: 'durable',
      after: { at, id },
    });
  } finally {
    b.sync.dispose();
  }
});

it('does not release a signed proposal after a superseding local edit', async () => {
  const a = await started();
  try {
    a.edit('A');
    await vi.advanceTimersByTimeAsync(QUIET_MS);
    const req = a.requests.at(-1)!.req;
    a.edit('B');
    const { at, id } = record(180, 'A');
    a.client.receive({ t: 'sync.proposed', req, at, id });
    expect(a.checkpoints).toEqual([{ t: 'sync.persisted', req, id, saved: false }]);
    expect(load(account, tag).pending).toBe('"B"');
  } finally {
    a.sync.dispose();
  }
});
