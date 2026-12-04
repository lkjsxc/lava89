import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { bindSyncAccount } from '../src/engine/app-sync.ts';
import type { AccountState, Accounts, Engine } from '../src/engine/client-api.ts';
import { createSyncClient } from '../src/engine/client-sync.ts';
import type { SyncRecord, ToEngine } from '../src/engine/protocol.ts';
import { createRecordSync } from '../src/engine/record-sync.ts';
import { createSignerOrchestrator } from '../src/engine/signer-orchestrator.ts';
import { layoutKey } from '../src/shared/layout-store.ts';
import { createSettings } from '../src/shared/settings.ts';
import { createSignal } from '../src/shared/signal.ts';
import { createWmStore } from '../src/wm/store.ts';
import { registerWmSync } from '../src/wm/sync.ts';

const tag = 'lava89:wm:wide';
const a = 'a'.repeat(64),
  b = 'b'.repeat(64);
const event = (content: string, at = 10, id = 'b'.repeat(64)): SyncRecord => ({
  tag,
  content,
  at,
  id,
});
function fixture(orchestrator = createSignerOrchestrator(), stored = 'default') {
  const messages: ToEngine[] = [];
  const client = createSyncClient(
    { post: (message) => messages.push(message), listen() {}, close() {} },
    orchestrator,
  );
  const jobs = () => messages.filter((message) => message.t === 'sync.request');
  const read = () => jobs().filter((message) => message.operation.op === 'read');
  const write = () => jobs().filter((message) => message.operation.op === 'write');
  const result = (status: string, records: SyncRecord[] = []) =>
    client.receive({ t: 'sync.result', req: jobs().at(-1)!.req, status, records });
  const coordinator = createRecordSync(client);
  let value = stored;
  const changed = coordinator.register(tag, {
    snapshot: () => value,
    apply(content) {
      if (typeof content !== 'string') return false;
      value = content;
      return true;
    },
  });
  return {
    client,
    coordinator,
    read,
    write,
    jobs,
    result,
    value: () => value,
    edit(next: string) {
      value = next;
      changed();
    },
    initial(next: string) {
      value = next;
      changed(true);
    },
    messages,
  };
}
beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});
const after = { at: 20, id: b };
const turn = () => vi.advanceTimersByTimeAsync(0);
it('ignores sign-in initialization, protects real edits until startup read succeeds, and scopes account state', async () => {
  const f = fixture();
  const accounts = createSignal<Accounts>({ accounts: [] });
  const accountState = createSignal<AccountState>({ phase: 'ready' });
  const settings = createSettings();
  // Settings changes are notified by an earlier listener than the WM account listener.
  accounts.subscribe(({ active }) => settings.setAccount(active ?? ''));
  const engine = { accounts, accountState, me: () => accounts.get().active ?? '' } as Engine;
  const off = bindSyncAccount(engine, settings, f.coordinator);
  accounts.subscribe(() => f.edit('automatic-login-tab'));
  const signIn = (pubkey: string) =>
    accounts.set({
      active: pubkey,
      accounts: [{ author: { pubkey }, signer: 'local' }] as unknown as Accounts['accounts'],
    });
  signIn(a);
  await turn();
  expect(f.read()).toHaveLength(1);
  f.result('ok', [event('remote-a')]);
  await turn();
  expect(f.value()).toBe('remote-a');
  await vi.advanceTimersByTimeAsync(60_100);
  expect(f.write()).toHaveLength(0);
  f.edit('dirty-a');
  signIn(b);
  await turn();
  f.result('ok', [event('remote-b')]);
  await turn();
  expect(f.value()).toBe('remote-b');
  signIn(a);
  await turn();
  expect(f.value()).toBe('dirty-a');
  f.result('offline');
  await vi.advanceTimersByTimeAsync(120_100);
  expect(f.write()).toHaveLength(0);
  f.client.retry();
  f.result('ok', [event('newer-a', 20)]);
  await turn();
  expect(f.value()).toBe('dirty-a');
  await vi.advanceTimersByTimeAsync(1);
  expect(f.write().at(-1)?.operation).toEqual({ op: 'write', tag, content: 'dirty-a', after });
  f.result('ok', [event('dirty-a', 21)]);
  await turn();
  expect(f.client.status.get()).toMatchObject({ state: 'synced', writes: 1, pending: 0 });
  off();
  settings.dispose();
});

it('uses deterministic timestamp/ID tie-break and sends known IDs on subsequent reads', async () => {
  const f = fixture();
  f.coordinator.session(a, true);
  f.result('ok', [event('first')]);
  await turn();
  f.client.retry();
  expect(f.read().at(-1)?.operation).toEqual({
    op: 'read',
    tags: [tag],
    known: { [tag]: 'b'.repeat(64) },
  });
  f.result('ok', [event('loses', 10, 'c'.repeat(64)), event('wins', 10, 'a'.repeat(64))]);
  await turn();
  expect(f.value()).toBe('wins');
  f.initial('migration');
  await vi.advanceTimersByTimeAsync(60_100);
  expect(f.write()).toHaveLength(0);
  f.coordinator.dispose();
});

it('reports unsupported, denied, opt-out and no-write-relay without signer storms', async () => {
  const f = fixture();
  const key = vi.fn(async () => a);
  const signEvent = vi.fn();
  const decrypt = vi.fn(async () => {
    throw new Error('denied');
  });
  const encrypt = vi.fn();
  vi.stubGlobal('nostr', { getPublicKey: key, signEvent });
  f.coordinator.session(a, true, 'extension');
  await turn();
  expect(f.client.status.get()).toMatchObject({ state: 'unsupported-signer' });
  expect(f.read()).toHaveLength(0);
  vi.stubGlobal('nostr', { getPublicKey: key, signEvent, nip44: { decrypt, encrypt } });
  f.client.retry();
  await turn();
  const req = f.read().at(-1)!.req;
  f.client.receive({
    t: 'sync.signer',
    weight: 2,
    req,
    call: 'call-1',
    account: a,
    operation: 'nip44.decrypt',
    data: 'fixture',
    expiresAt: Date.now() + 60_000,
  });
  await turn();
  expect(key).toHaveBeenCalledTimes(1);
  expect(decrypt).toHaveBeenCalledTimes(1);
  f.result('signer-refused');
  await turn();
  expect(f.client.status.get()).toMatchObject({
    state: 'consent-denied',
    reason: 'signer-refused',
  });
  f.coordinator.suspend();
  f.coordinator.session(a, true, 'extension');
  await turn();
  expect(f.read()).toHaveLength(1);
  expect(decrypt).toHaveBeenCalledTimes(1);
  f.coordinator.suspend();
  f.coordinator.session(a, false, 'opt-out');
  expect(f.client.status.get()).toMatchObject({ state: 'disabled', reason: 'opt-out' });
  f.edit('disabled-edit');
  await vi.advanceTimersByTimeAsync(120_100);
  expect(f.write()).toHaveLength(0);
  f.coordinator.suspend();
  f.coordinator.session(b, true);
  f.result('no-write-relay');
  await turn();
  expect(f.client.status.get()).toMatchObject({ state: 'no-write-relays' });
  f.coordinator.dispose();
});

it('preserves a cached-account layout edit before Worker readiness, even without sync relay', async () => {
  const first = fixture();
  first.coordinator.session(a, true);
  first.result('ok', [event('compose')]);
  await turn();
  first.coordinator.dispose();

  const f = fixture(createSignerOrchestrator(), 'compose');
  const accounts = createSignal<Accounts>({
    active: a,
    accounts: [{ author: { pubkey: a }, signer: 'local' }] as unknown as Accounts['accounts'],
  });
  const accountState = createSignal<AccountState>({ phase: 'loading' });
  const settings = createSettings(a);
  const engine = { accounts, accountState, me: () => accounts.get().active ?? '' } as Engine;
  const off = bindSyncAccount(engine, settings, f.coordinator);
  await turn();
  expect(f.value()).toBe('compose');
  expect(f.jobs()).toHaveLength(0);
  f.edit('global');
  accountState.set({ phase: 'ready' });
  await turn();
  expect(f.value()).toBe('global');
  expect(f.read()).toHaveLength(1);
  f.result('offline');
  await vi.advanceTimersByTimeAsync(60_100);
  expect(f.value()).toBe('global');
  expect(f.write()).toHaveLength(0);
  f.client.retry();
  f.result('ok', [event('remote-newer', 20)]);
  await turn();
  expect(f.value()).toBe('global');
  expect(f.write().at(-1)?.operation).toEqual({ op: 'write', tag, content: 'global', after });
  off();
  settings.dispose();
});

it('keeps the device layout for a new read-only account without publishing an inherited layout', async () => {
  const messages: ToEngine[] = [];
  const client = createSyncClient({
    post: (message) => messages.push(message),
    listen() {},
    close() {},
  });
  const coordinator = createRecordSync(client);
  const store = createWmStore('wide');
  const key = layoutKey('main');
  const layout = { type: 'pane', id: 'local-layout', tabs: ['global', 'home'], active: 'global' };
  store.save(key, layout);
  registerWmSync(coordinator, store, 'wide');
  coordinator.session(a, false, 'opt-out');
  coordinator.session(b, false, 'unsupported-signer');
  expect(store.get(key)).toEqual(layout);
  expect(messages).toHaveLength(0);
  coordinator.session(b, true);
  const read = messages.findLast((message) => message.t === 'sync.request')!;
  expect(read.operation.op).toBe('read');
  client.receive({ t: 'sync.result', req: read.req, status: 'ok', records: [] });
  await vi.advanceTimersByTimeAsync(120_100);
  expect(messages.filter((message) => message.t === 'sync.request')).toHaveLength(1);
  coordinator.dispose();
  store.dispose();
});

it('probes opted-out extension capability without signer calls, and resumes only after read', async () => {
  const f = fixture();
  const getPublicKey = vi.fn(async () => a);
  const signEvent = vi.fn();
  const encrypt = vi.fn();
  const decrypt = vi.fn();
  vi.stubGlobal('nostr', { getPublicKey, signEvent });
  f.coordinator.session(a, false, 'extension-opt-out');
  await turn();
  expect(f.client.status.get()).toMatchObject({
    account: a,
    state: 'unsupported-signer',
    reason: 'unsupported',
  });
  vi.stubGlobal('nostr', { getPublicKey, signEvent, nip44: { encrypt, decrypt } });
  f.coordinator.suspend();
  f.coordinator.session(a, false, 'extension-opt-out');
  await turn();
  expect(f.client.status.get()).toMatchObject({ account: a, state: 'disabled', reason: 'opt-out' });
  f.edit('off-edit');
  await vi.advanceTimersByTimeAsync(120_100);
  expect(f.jobs()).toHaveLength(0);
  for (const method of [getPublicKey, signEvent, encrypt, decrypt])
    expect(method).not.toHaveBeenCalled();
  f.coordinator.session(a, true, 'extension');
  await turn();
  expect(f.read()).toHaveLength(1);
  // Switching off cancels the read already sent to the Worker.
  f.coordinator.session(a, false, 'extension-opt-out');
  expect(f.messages.at(-1)?.t).toBe('sync.cancel');
  f.result('ok', [event('late-remote')]);
  await vi.advanceTimersByTimeAsync(60_100);
  expect([f.value(), f.jobs().length]).toEqual(['off-edit', 1]);
  f.coordinator.session(a, true, 'extension');
  await turn();
  expect([f.read().length, f.write().length]).toEqual([2, 0]);
  f.result('ok');
  await vi.advanceTimersByTimeAsync(1);
  expect(f.write().at(-1)?.operation).toEqual({ op: 'write', tag, content: 'off-edit' });
  f.coordinator.dispose();
});
