import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SyncStatus } from '../src/engine/client-sync.ts';
import type { Account } from '../src/engine/protocol.ts';
import { setLang, t } from '../src/shared/i18n.ts';
import { createSignal } from '../src/shared/signal.ts';
import { syncEntry } from '../src/views/settings-sync.ts';
import { syncLine } from '../src/views/settings-sync-status.ts';
import { person, setup } from './wishes-support.ts';

const me = person.pubkey;
const NOW = 1_800_000_000_000;
const status = (s: Partial<SyncStatus>): SyncStatus => ({
  account: me,
  state: 'synced',
  reads: 0,
  writes: 0,
  pending: 0,
  ...s,
});
beforeEach(() => setLang('en'));
afterEach(() => {
  localStorage.clear();
  document.body.replaceChildren();
  vi.useRealTimers();
});

it.each([
  [{ state: 'syncing' }, 'sync.status.syncing', undefined],
  [{ state: 'synced', lastSyncedAt: NOW - 3_000 }, 'sync.status.justNow', undefined],
  [{ state: 'synced', lastSyncedAt: NOW - 5 * 60_000 }, 'sync.status.synced', undefined],
  [{ state: 'synced', lastSyncedAt: NOW - 40 * 86_400_000 }, 'sync.status.syncedOn', undefined],
  [{ state: 'synced' }, 'sync.status.syncedPlain', undefined],
  [{ state: 'consent-denied', reason: 'signer-refused' }, 'sync.status.denied', 'retry'],
  [{ state: 'no-write-relays', reason: 'no-write-relay' }, 'sync.status.noRelays', 'relays'],
  [{ state: 'error', reason: 'offline' }, 'sync.status.error', 'retry'],
] as const)('maps %j to %s with action %s', (partial, key, action) => {
  const line = syncLine(status(partial), me, NOW);
  expect(line?.key).toBe(key);
  expect(line?.action).toBe(action);
  expect(line?.problem).toBe(action !== undefined);
});

it('says nothing for disabled, unsupported or missing status', () => {
  expect(syncLine(status({ state: 'disabled' }), me, NOW)).toBeUndefined();
  expect(syncLine(status({ state: 'unsupported-signer' }), me, NOW)).toBeUndefined();
  expect(syncLine(undefined, me, NOW)).toBeUndefined();
  expect(syncLine(status({}), '', NOW)).toBeUndefined();
});

it('rejects the status of another account, whatever its state', () => {
  for (const state of ['syncing', 'synced', 'consent-denied', 'no-write-relays', 'error'] as const)
    expect(syncLine(status({ state, account: 'b'.repeat(64) }), me, NOW)).toBeUndefined();
});

it('reads a retry as a new attempt while syncing', () => {
  expect(syncLine(status({ state: 'syncing' }), me, NOW, true)?.key).toBe('sync.status.trying');
});

it('words the relative time in both languages', () => {
  const s = status({ lastSyncedAt: NOW - 5 * 60_000 });
  const line = syncLine(s, me, NOW);
  expect(t(line!.key, line!.vars)).toBe('Synced 5m ago');
  setLang('ja');
  expect(t(line!.key, { time: '5分前' })).toBe('5分前に同期しました');
});

function fixture(initial: Partial<SyncStatus> = {}, account: Partial<Account> = {}) {
  const f = setup();
  const sync = createSignal<SyncStatus>(status(initial));
  const retry = vi.fn();
  Object.assign(f.engine, { sync: { status: sync, retry }, me: () => me });
  f.engine.accounts.set({
    active: me,
    accounts: [{ author: person, signer: 'local', unread: 0, ...account }],
  } as never);
  const view = syncEntry(f.env);
  f.el.append(view.entry.node);
  view.entry.sync(f.env.settings.get(), null);
  const line = f.el.querySelector<HTMLElement>('.syncline')!;
  const button = line.querySelector<HTMLButtonElement>('button')!;
  return { ...f, view, line, button, sync, retry };
}

it('shows the status under the switch and follows it without moving', () => {
  const f = fixture({ state: 'syncing' });
  expect(f.line.getAttribute('role')).toBe('status');
  expect(f.line.textContent).toContain('Syncing…');
  expect(f.button.hidden).toBe(true);
  f.sync.set(status({ state: 'consent-denied', reason: 'signer-refused' }));
  expect(f.line.textContent).toContain('Your signer declined');
  expect(f.button.hidden).toBe(false);
  f.view.dispose();
});

it('retries once, shows it is trying, and returns to the result', () => {
  const f = fixture({ state: 'consent-denied', reason: 'signer-refused' });
  f.button.click();
  expect(f.retry).toHaveBeenCalledTimes(1);
  f.sync.set(status({ state: 'syncing' }));
  expect(f.line.textContent).toContain('Trying again…');
  f.sync.set(status({ state: 'synced', lastSyncedAt: Date.now() }));
  expect(f.line.textContent).toContain('Synced just now');
  f.sync.set(status({ state: 'syncing' }));
  expect(f.line.textContent).toContain('Syncing…'); // an ordinary pass is not a retry
  f.view.dispose();
});

it('shows no line while off, unavailable or for another account, and no retry call', () => {
  const f = fixture({ state: 'error', reason: 'offline' });
  expect(f.line.hidden).toBe(false);
  f.env.settings.patch({ relaySync: false });
  f.view.entry.sync(f.env.settings.get(), null);
  expect(f.line.hidden).toBe(true);
  f.env.settings.patch({ relaySync: true });
  f.view.entry.sync(f.env.settings.get(), null);
  f.sync.set(status({ state: 'error', account: 'b'.repeat(64) }));
  expect(f.line.hidden).toBe(true);
  expect(f.retry).not.toHaveBeenCalled();
  f.view.dispose();
});

it('shows the right reason for an extension without NIP-44 and one that is missing', () => {
  const lacks = fixture(
    { state: 'unsupported-signer', reason: 'unsupported' },
    { signer: 'extension' },
  );
  expect(lacks.el.textContent).toContain('cannot encrypt the way sync needs (NIP-44');
  expect(lacks.line.hidden).toBe(true);
  lacks.view.dispose();
  document.body.replaceChildren();
  const gone = fixture(
    { state: 'unsupported-signer', reason: 'signer-missing' },
    { signer: 'extension' },
  );
  expect(gone.el.textContent).toContain('No browser extension was found');
  gone.view.dispose();
});
