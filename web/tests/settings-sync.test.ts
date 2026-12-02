import { afterEach, beforeEach, expect, it } from 'vitest';
import type { SyncStatus } from '../src/engine/client-sync.ts';
import type { Account } from '../src/engine/protocol.ts';
import { setLang } from '../src/shared/i18n.ts';
import { createSignal } from '../src/shared/signal.ts';
import { syncEntry, syncWhy } from '../src/views/settings-sync.ts';
import { person, setup } from './wishes-support.ts';

beforeEach(() => setLang('en'));
afterEach(() => {
  localStorage.clear();
  document.body.replaceChildren();
});

function fixture(account: Partial<Account> = {}, initial: Partial<SyncStatus> = {}) {
  const f = setup();
  const status = createSignal<SyncStatus>({
    account: person.pubkey,
    state: 'synced',
    reads: 1,
    writes: 0,
    pending: 0,
    ...initial,
  });
  Object.assign(f.engine, { sync: { status }, me: () => f.engine.accounts.get().active ?? '' });
  f.engine.accounts.set({
    active: person.pubkey,
    accounts: [{ author: person, signer: 'local', unread: 0, ...account }],
  } as never);
  const view = syncEntry(f.env);
  f.el.append(view.entry.node);
  view.entry.sync(f.env.settings.get(), null);
  const box = f.el.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  return { ...f, view, box, status };
}

it.each(['local', 'extension'] as const)(
  'is on by default and writes the relaySync preference for %s',
  (signer) => {
    const f = fixture({ signer });
    expect(f.box.checked).toBe(true);
    expect(f.box.disabled).toBe(false);
    f.box.click();
    expect(f.env.settings.get().relaySync).toBe(false);
    f.view.entry.sync(f.env.settings.get(), null);
    expect(f.el.querySelector('.sitem')?.classList.contains('changed')).toBe(true);
    f.box.click();
    expect(f.env.settings.get().relaySync).toBe(true);
    f.view.dispose();
    f.env.settings.dispose();
  },
);

it.each([
  ['extension', {}, 'A browser extension signs this account', 'sync.off.extension'],
  ['remote', {}, 'A remote signer signs this account', 'sync.off.remote'],
  ['none', {}, 'public key only', 'sync.off.readonly'],
  ['local', { locked: true }, 'This account is locked', 'sync.off.locked'],
  ['extension', { locked: true }, 'This account is locked', 'sync.off.locked'],
] as const)('shows %s accounts off and disabled with the reason', (signer, extra, reason, key) => {
  const f = fixture({ signer, ...extra }, { state: 'unsupported-signer', reason: 'unsupported' });
  expect(syncWhy(person.pubkey, f.engine.accounts.get().accounts[0], f.status.get())).toBe(key);
  expect(f.box.checked).toBe(false);
  expect(f.box.disabled).toBe(true);
  expect(f.el.textContent).toContain(reason);
  expect(f.env.settings.get().relaySync).toBe(true); // the stored choice is untouched
  f.view.dispose();
  f.env.settings.dispose();
});

it('redraws capability changes, even with focus, and leaves eligible failures switchable', () => {
  const f = fixture({ signer: 'extension' });
  f.box.focus();
  f.status.update((s) => ({ ...s, state: 'unsupported-signer', reason: 'unsupported' }));
  expect(f.box.disabled).toBe(true);
  expect(f.box.checked).toBe(false);
  for (const state of ['consent-denied', 'no-write-relays', 'error', 'syncing'] as const) {
    f.status.update((s) => ({ ...s, state }));
    expect(f.box.disabled).toBe(false);
    expect(f.box.checked).toBe(true);
  }
  f.status.update((s) => ({ ...s, account: 'b'.repeat(64), state: 'unsupported-signer' }));
  expect(f.box.disabled).toBe(false); // previous account's status is not authority
  f.env.settings.patch({ relaySync: false });
  f.status.update((s) => ({ ...s, account: person.pubkey, state: 'disabled', reason: 'opt-out' }));
  expect(f.box.disabled).toBe(false);
  expect(f.box.checked).toBe(false);
  f.engine.accounts.set({ accounts: [] });
  expect(syncWhy('', undefined, f.status.get())).toBe('sync.off.signedout');
  expect(f.box.disabled).toBe(true);
  expect(f.box.checked).toBe(false);
  f.view.dispose();
  f.env.settings.dispose();
});
