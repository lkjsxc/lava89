import { afterEach, beforeEach, expect, it } from 'vitest';
import type { Account } from '../src/engine/protocol.ts';
import { setLang } from '../src/shared/i18n.ts';
import { syncEntry } from '../src/views/settings-sync.ts';
import { person, setup } from './wishes-support.ts';

beforeEach(() => setLang('en'));
afterEach(() => {
  localStorage.clear();
  document.body.replaceChildren();
});

function fixture(account: Partial<Account> = {}) {
  const f = setup();
  f.engine.accounts.set({
    active: person.pubkey,
    accounts: [{ author: person, signer: 'local', unread: 0, ...account }],
  } as never);
  const view = syncEntry(f.env);
  f.el.append(view.entry.node);
  view.entry.sync(f.env.settings.get(), null);
  const box = f.el.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  return { ...f, view, box };
}

it('is on by default and the switch writes the relaySync setting', () => {
  const f = fixture();
  expect(f.box.checked).toBe(true);
  expect(f.box.disabled).toBe(false);
  f.box.checked = false;
  f.box.dispatchEvent(new Event('change'));
  expect(f.env.settings.get().relaySync).toBe(false);
  f.view.entry.sync(f.env.settings.get(), null);
  expect(f.el.querySelector('.sitem')?.classList.contains('changed')).toBe(true);
  f.box.checked = true;
  f.box.dispatchEvent(new Event('change'));
  expect(f.env.settings.get().relaySync).toBe(true);
  f.view.dispose();
});

it.each([
  ['extension', {}, 'A browser extension signs this account'],
  ['remote', {}, 'A remote signer signs this account'],
  ['none', {}, 'public key only'],
  ['local', { locked: true }, 'This account is locked'],
] as const)('shows %s accounts off and disabled with the reason', (signer, extra, reason) => {
  const f = fixture({ signer, ...extra });
  expect(f.box.checked).toBe(false);
  expect(f.box.disabled).toBe(true);
  expect(f.el.textContent).toContain(reason);
  expect(f.env.settings.get().relaySync).toBe(true); // the stored choice is untouched
  f.view.dispose();
});
