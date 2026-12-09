// The Wallet tab: every fixture state, every signer, both languages. It reads only, and no money command leaves it.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { walletFixtures } from '../src/engine/mock/wallet-fixtures.ts';
import type { WalletCommand, WalletState } from '../src/engine/wallet-types.ts';
import { setLang } from '../src/shared/i18n.ts';
import { mountWallet } from '../src/views/wallet.ts';

vi.mock('qrcode', () => ({ default: { toCanvas: vi.fn(() => Promise.resolve()) } }));

import { PUBKEY, vaultEnv } from './vault-ui-fixture.ts';

type Signer = 'local' | 'extension' | 'remote' | 'none';
function setup(signer: Signer = 'local', lang: 'en' | 'ja' = 'en', extra = {}) {
  const x = vaultEnv({ signer, ...extra }, 27);
  setLang(lang);
  const receivers: ((s: WalletState) => void)[] = [];
  const closed = vi.fn();
  const commands: WalletCommand[] = [];
  const watch = vi.fn((_account: string, receive: (s: WalletState) => void) => {
    receivers.push(receive);
    return { close: closed };
  });
  Object.assign(x.env.engine, {
    wallet: { watch, command: (_a: string, c: WalletCommand) => (commands.push(c), 'op') },
  });
  const dispose = mountWallet(x.el, x.env);
  const push = (s: WalletState) => receivers.at(-1)?.(s);
  return { ...x, watch, closed, commands, push, mounted: dispose };
}
beforeEach(() => localStorage.clear());
afterEach(() => {
  document.body.replaceChildren();
  setLang('en');
});
const enabled = (el: HTMLElement) =>
  [...el.querySelectorAll('button')].filter(
    (b) => !b.disabled && !b.closest('[hidden]') && b.getAttribute('aria-disabled') !== 'true',
  );
const fixtures = Object.entries(walletFixtures(PUBKEY));

it.each(['en', 'ja'] as const)(
  'draws every fixture state in %s with no implicit money command and no secret',
  (lang) => {
    for (const [name, state] of fixtures) {
      const s = setup('local', lang);
      s.push(state);
      const text = s.el.textContent ?? '';
      expect(text, name).not.toMatch(/mock-invoice|mock-nutzap|proof|secret|nsec|\{n\}|\{why\}/i);
      for (const b of enabled(s.el).filter((b) => !b.closest('.winvoice')))
        expect(
          [
            'wallet-refresh',
            'wallet-sign-in',
            'wallet-setup',
            'wallet-receive',
            'wallet-more',
            'wallet-claim',
            'wallet-scope-activity',
            'wallet-scope-mints',
            'wallet-deposit',
            'wallet-send',
            'wallet-withdraw',
            'wallet-withdraw-paste',
            'wallet-withdraw-retry',
            'wallet-new-invoice',
            'wallet-check',
            'wallet-pay-retry',
            'wallet-retry',
            'wallet-redeem-all',
            'wallet-redeem',
          ],
          `${name}: ${b.textContent}`,
        ).toContain(b.dataset.f);
      for (const b of s.el.querySelectorAll<HTMLElement>('[data-f="wallet-send"]')) {
        const before = b.getAttribute('aria-expanded');
        b.click();
        expect(s.el.querySelector('[data-f="wallet-send"]')?.getAttribute('aria-expanded')).toBe(
          before === 'true' ? 'false' : 'true',
        );
      }
      expect(s.commands, name).toEqual([]);
      expect(s.el.scrollWidth, name).toBeGreaterThanOrEqual(0);
      s.mounted();
    }
  },
);
it('shows confirmed totals with per-mint status and keeps pending and unchecked amounts apart', () => {
  const s = setup();
  s.push(walletFixtures(PUBKEY).ready!);
  expect(s.el.querySelector('.wtotal')?.textContent).toBe('1,280sat');
  expect(s.el.querySelector('.wmint-pills')?.textContent).toContain('Not checked yet');
  s.el.querySelector<HTMLElement>('[data-f="wallet-scope-mints"]')!.click();
  const rows = [...s.el.querySelectorAll<HTMLElement>('.wunit')];
  const fig = (row: HTMLElement, kind: string) => row.querySelector(`.${kind} b`)?.textContent;
  expect(rows).toHaveLength(2);
  expect([
    fig(rows[0]!, 'wf-unspent'),
    fig(rows[0]!, 'wf-pending'),
    fig(rows[0]!, 'wf-unchecked'),
  ]).toEqual(['1,280', '16', '0']);
  expect([fig(rows[1]!, 'wf-unspent'), fig(rows[1]!, 'wf-unchecked')]).toEqual(['–', '64']);
  expect(rows[1]?.textContent).toContain('the connection to the mint failed');
  expect(s.el.querySelector('.wtotal')?.textContent).toContain('1,280');
});
it('says a partial read is partial, and a refresh in progress with its step', () => {
  const s = setup();
  s.push(walletFixtures(PUBKEY).partial!);
  expect(s.el.querySelector('.wpartial')?.textContent).toMatch(/Partial read/);
  expect(s.el.querySelector('.wkv, .wsec')?.textContent).toBeTruthy();
  expect(s.el.textContent).toContain('does not match this wallet');
  s.push(walletFixtures(PUBKEY).refreshing!);
  expect(s.el.querySelector('.wstatus')?.textContent).toMatch(/Checking balances with the mints/);
  const refresh = s.el.querySelector<HTMLElement>('[data-f="wallet-refresh"]')!;
  expect(refresh.getAttribute('aria-disabled')).toBe('true');
  refresh.click();
  expect(s.commands).toEqual([]);
  s.push(walletFixtures(PUBKEY).ready!);
  refresh.click();
  expect(s.commands).toEqual([{ type: 'refresh' }]);
});
it('opens the wallet only for a signer that can decrypt it', () => {
  for (const signer of ['extension', 'none'] as const) {
    const s = setup(signer);
    expect(s.watch, signer).not.toHaveBeenCalled();
    expect(s.el.querySelector('.wstate')?.textContent, signer).toMatch(
      signer === 'none' ? /read only/ : /NIP-07|extension/,
    );
  }
  const remote = setup('remote');
  expect(remote.watch).toHaveBeenCalledOnce();
  expect(remote.el.textContent).toContain('NIP-46');
  expect(remote.el.querySelector('.wstatus')?.textContent).toMatch(/signer app can see/);
  expect(setup('local').el.textContent).toContain('Key on this device');
});
it('signed out asks to sign in and watches nothing; hiding the tab releases the watch', () => {
  const out = setup();
  out.accounts.set({ active: undefined, accounts: [] });
  expect(out.el.querySelector('.wfirst')?.textContent).toContain('Use your wallet for ecash');
  expect(out.el.querySelectorAll('.wfirst-action')).toHaveLength(4);
  expect(out.el.querySelectorAll('.wfirst button')).toHaveLength(1);
  expect(out.el.querySelector('.wtotal')).toBeNull();
  out.el.querySelector<HTMLElement>('[data-f="wallet-sign-in"]')?.click();
  expect(out.open).toHaveBeenCalledWith('account');
  const s = setup();
  expect(s.watch).toHaveBeenCalledWith(PUBKEY, expect.any(Function));
  s.visible.set(false);
  expect(s.closed).toHaveBeenCalledOnce();
  s.visible.set(true);
  expect(s.watch).toHaveBeenCalledTimes(2);
  s.mounted();
  expect(s.closed).toHaveBeenCalledTimes(2);
});
it('no wallet, loading and failure each say what is true', () => {
  const s = setup();
  expect(s.el.textContent).toContain('Reading the wallet');
  s.push(walletFixtures(PUBKEY).setup!);
  expect(s.el.textContent).toContain('No wallet was found');
  expect(s.el.querySelector('[data-f="wallet-setup"]')?.getAttribute('aria-disabled')).toBe(
    'false',
  );
  s.push(walletFixtures(PUBKEY).failed!);
  expect(s.el.textContent).toContain('the signer refused');
});

const control = (el: HTMLElement, name: string) =>
  el.querySelector<HTMLButtonElement>(`[data-f="wallet-${name}"]`)!;
it('requires a current explicit trust approval and clears it on hide', () => {
  const s = setup();
  const base = walletFixtures(PUBKEY).setup!;
  const preview = walletFixtures(PUBKEY).setupTrust!.operations[0]!.setupPreview!;
  s.push(base);
  control(s.el, 'setup').click();
  const field = s.el.querySelector<HTMLInputElement>('[data-f="wallet-mint-address"]')!;
  field.value = 'https://mint.example';
  field.dispatchEvent(new Event('input'));
  field.closest('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
  expect(s.commands).toEqual([
    { type: 'setup', mints: ['https://mint.example'], relays: base.setupRelays },
  ]);
  expect(control(s.el, 'create').disabled).toBe(true);
  s.push({
    ...base,
    operations: [
      {
        id: 'op',
        type: 'setup',
        phase: 'awaiting-trust',
        retryable: false,
        setupMints: [{ phase: 'ready' }],
        setupPreview: preview,
      },
    ],
  });
  expect(control(s.el, 'create').disabled).toBe(true);
  control(s.el, 'trust').click();
  expect(control(s.el, 'create').disabled).toBe(false);
  control(s.el, 'create').click();
  expect(s.commands.at(-1)).toEqual({
    type: 'setup',
    mints: ['https://mint.example'],
    relays: preview.relays,
    confirm: preview.approval,
  });
  expect(control(s.el, 'create').disabled).toBe(true);
  s.visible.set(false);
  s.visible.set(true);
  s.push(base);
  expect(s.el.querySelector('.wsetup')).toBeNull();
  s.mounted();
});
it('redeems only trusted rows on explicit action and never replays an interrupted command', () => {
  const s = setup();
  const base = walletFixtures(PUBKEY).incoming!;
  s.push(base);
  control(s.el, 'receive').click();
  expect(s.commands).toEqual([]);
  control(s.el, 'redeem-all').click();
  expect(s.commands).toEqual([{ type: 'redeem', event: base.incoming![0]!.event }]);
  expect(control(s.el, 'redeem-all').disabled).toBe(true);
  const interrupted = walletFixtures(PUBKEY).redeemPending!;
  s.push({ ...interrupted, operations: interrupted.operations.map((o) => ({ ...o, id: 'op' })) });
  expect(s.commands).toHaveLength(1);
  control(s.el, 'retry').click();
  expect(s.commands.at(-1)).toEqual({
    type: 'retry',
    operation: interrupted.operations[0]!.journal!.operation,
  });
  s.mounted();
});

it('opens claim details without sending a command and shows a sender in Activity', () => {
  const s = setup();
  s.push(walletFixtures(PUBKEY).incoming!);
  expect(s.el.querySelector('.wacts [data-wallet-activity] .av')).not.toBeNull();
  s.el.querySelector<HTMLElement>('[data-f="wallet-claim"]')!.click();
  expect(s.el.querySelector('.wreceive')).not.toBeNull();
  expect(s.commands).toEqual([]);
});
