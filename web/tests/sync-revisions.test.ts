import { afterEach, expect, it, vi } from 'vitest';
import { createSyncClient } from '../src/engine/client-sync.ts';
import type { SyncRecord, ToEngine } from '../src/engine/protocol.ts';
import { createRecordSync, QUIET_MS } from '../src/engine/record-sync.ts';
import { load } from '../src/engine/record-sync-meta.ts';

const account = 'a'.repeat(64);
const tag = 'lava89:wm:wide';
const record = (at: number, content: unknown): SyncRecord => ({
  at,
  content,
  id: at.toString(16).padStart(64, '0'),
  tag,
});
function page(orderByEdit = false) {
  const requests: Extract<ToEngine, { t: 'sync.request' }>[] = [];
  const client = createSyncClient({
    post(msg) {
      if (msg.t === 'sync.request') requests.push(msg);
    },
    listen() {},
    close() {},
  });
  let value = 'initial';
  const sync = createRecordSync(client);
  const notify = sync.register(tag, {
    snapshot: () => value,
    orderByEdit,
    apply(v) {
      if (typeof v !== 'string') return false;
      value = v;
      return true;
    },
  });
  sync.session(account, true);
  return {
    client,
    sync,
    requests,
    edit(next: string) {
      value = next;
      notify();
    },
    value: () => value,
    reply(req: string, status: string, ...records: SyncRecord[]) {
      client.receive({ t: 'sync.result', req, status, records });
      return vi.advanceTimersByTimeAsync(0);
    },
  };
}
afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
  sessionStorage.clear();
});

it('retains dirty content across a late write acknowledgement, a restart and a lagging relay', async () => {
  vi.useFakeTimers();
  const a = page();
  await a.reply(a.requests[0]!.req, 'ok', record(10, 'before'));
  a.edit('dragged');
  await vi.advanceTimersByTimeAsync(QUIET_MS);
  const writing = a.requests.at(-1)!;
  expect(writing.operation.op).toBe('write');
  a.client.retry();
  await a.reply(a.requests.at(-1)!.req, 'ok', record(20, 'concurrent'));
  await a.reply(writing.req, 'ok', record(11, 'dragged'));
  expect(a.value()).toBe('dragged');
  expect(load(account, tag)).toMatchObject({ at: 20, pending: '"dragged"' });
  a.sync.dispose();

  const b = page();
  await b.reply(b.requests[0]!.req, 'ok', record(11, 'dragged'));
  await vi.advanceTimersByTimeAsync(QUIET_MS);
  const retry = b.requests.at(-1)!;
  expect(retry.operation).toEqual({
    op: 'write',
    tag,
    content: 'dragged',
    after: { at: 20, id: record(20, '').id },
  });
  await b.reply(retry.req, 'unchanged');
  expect(load(account, tag)).toMatchObject({ at: 20, pending: '"dragged"' });
  await vi.advanceTimersByTimeAsync(QUIET_MS);
  await b.reply(b.requests.at(-1)!.req, 'unchanged', record(21, 'dragged'));
  expect(load(account, tag)).toMatchObject({ at: 21, pending: undefined, base: '"dragged"' });
  b.sync.dispose();
});

it('keeps the original edit order after reload and discards a strictly newer conflicting layout', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(100_000);
  const a = page(true);
  await a.reply(a.requests[0]!.req, 'ok', record(90, 'before'));
  a.edit('old');
  expect(load(account, tag).intentAt).toBe(100);
  a.sync.dispose();

  vi.setSystemTime(300_000);
  const b = page(true);
  expect(b.value()).toBe('old');
  expect(load(account, tag).intentAt).toBe(100);
  await b.reply(b.requests[0]!.req, 'ok', record(120, 'newer'));
  await vi.advanceTimersByTimeAsync(QUIET_MS);
  expect(b.value()).toBe('newer');
  expect(b.requests).toHaveLength(1);
  expect(load(account, tag)).toMatchObject({ at: 120, base: '"newer"', pending: undefined });
  b.sync.dispose();
});

it('retains a newer deliberate layout edit across an earlier conflicting read', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(100_000);
  const a = page(true);
  await a.reply(a.requests[0]!.req, 'ok', record(90, 'before'));
  a.edit('active');
  a.client.retry();
  await a.reply(a.requests.at(-1)!.req, 'ok', record(95, 'earlier'));
  expect(a.value()).toBe('active');
  await vi.advanceTimersByTimeAsync(QUIET_MS);
  expect(a.requests.at(-1)!.operation).toEqual({
    op: 'write',
    tag,
    content: 'active',
    after: { at: 95, id: record(95, '').id },
    intentAt: 100,
  });
  a.sync.dispose();
});
