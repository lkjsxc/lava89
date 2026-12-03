// Which of the Wallet tab's states is drawn: what is true about the account and the wallet read, in this order.
import type { WalletState } from '../engine/wallet-types.ts';
import { h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import type { Ability } from './can.ts';
import type { createWalletDeposit } from './wallet-deposit.ts';
import { errorWords, history, mints, nutzap, totals, type WalletSigner } from './wallet-parts.ts';
import type { createWalletReceive } from './wallet-receive.ts';
import type { createWalletSend } from './wallet-send.ts';
import type { createWalletSetup } from './wallet-setup.ts';
import type { createWalletWithdraw } from './wallet-withdraw.ts';

export type WalletCtx = {
  readonly ability: Ability;
  readonly signer?: WalletSigner;
  readonly now: number;
  signIn(): void;
  setup: ReturnType<typeof createWalletSetup>;
  receive: ReturnType<typeof createWalletReceive>;
  deposit: ReturnType<typeof createWalletDeposit>;
  payment: ReturnType<typeof createWalletSend>;
  withdraw: ReturnType<typeof createWalletWithdraw>;
  toggle(which: 'receive' | 'deposit' | 'send' | 'withdraw'): void;
};
const state = (...body: (Node | string)[]): HTMLElement =>
  h('div', { class: 'fstate muted wstate' }, ...body);

/** Why the wallet cannot be opened for this account, when it cannot. */
export function blocked(c: WalletCtx): Key | undefined {
  if (c.ability === 'read-only' || c.signer === 'none') return 'wtab.blocked.none';
  if (c.ability === 'locked') return 'wtab.blocked.locked';
  if (c.signer === 'extension') return 'wtab.blocked.extension';
  return undefined;
}
export function walletBody(s: WalletState | undefined, c: WalletCtx): Node[] {
  if (c.ability === 'signed-out' || s?.phase === 'signed-out')
    return [
      state(
        t('wtab.signedOut'),
        ' ',
        h(
          'button',
          { class: 'lnk', type: 'button', 'data-f': 'wallet-sign-in', onclick: c.signIn },
          t('wtab.signIn'),
        ),
      ),
    ];
  const why = blocked(c);
  if (why) return [state(t(why))];
  if (!s || s.phase === 'loading') {
    const journal = s?.operations.findLast((o) => o.journal);
    return [
      state(
        t(
          journal?.type === 'deposit'
            ? 'wtab.deposit.recovery'
            : journal?.type === 'withdraw'
              ? 'wtab.withdraw.recovery'
              : journal?.type === 'send'
                ? 'wtab.send.recovery'
                : journal
                  ? 'wtab.receive.recovery'
                  : 'wtab.loading',
        ),
      ),
    ];
  }
  if (s.phase === 'failed') return [state(t('wtab.failed', { why: errorWords(s.error) }))];
  if (c.setup.opened && s.setup !== 'configured') return [c.setup.render(s)];
  if (s.phase === 'needs-setup') {
    const routes = s.setupRelays?.length ?? 0;
    return [
      state(t(s.setup === 'invalid' ? 'wtab.setup.invalid' : 'wtab.setup.missing')),
      h(
        'div',
        { class: 'wactions' },
        h(
          'button',
          {
            class: 'btn',
            type: 'button',
            'data-f': 'wallet-setup',
            'aria-disabled':
              routes < 2 ||
              routes > 3 ||
              s.operations.some((o) =>
                ['checking', 'publishing', 'signing', 'discovering'].includes(o.phase),
              ),
            onclick: () => c.setup.open(s),
          },
          t('wtab.act.setup'),
        ),
        routes < 2 || routes > 3 ? h('p', { class: 'wline muted' }, t('wtab.setup.routes')) : null,
      ),
    ];
  }
  const partial = s.phase === 'partial' || s.discovery === 'partial';
  if (s.setup !== 'configured') return [state(t('wtab.partial'))];
  const column = (...nodes: (HTMLElement | null)[]) =>
    h('div', { class: 'wcol' }, ...nodes.filter((n): n is HTMLElement => !!n));
  return [
    partial ? h('p', { class: 'wline wpartial', role: 'status' }, t('wtab.partial')) : null,
    h(
      'div',
      { class: 'wcols' },
      column(
        totals(s.mints),
        h(
          'div',
          { class: 'wactions wactions-pay' },
          ...(['receive', 'deposit', 'send', 'withdraw'] as const).map((name) =>
            h(
              'button',
              {
                class: 'btn',
                type: 'button',
                'data-f': 'wallet-' + name,
                'aria-expanded': (name === 'receive'
                  ? c.receive
                  : name === 'deposit'
                    ? c.deposit
                    : name === 'send'
                      ? c.payment
                      : c.withdraw
                ).opened,
                onclick: () => c.toggle(name),
              },
              t(`wtab.act.${name}`),
            ),
          ),
        ),
        c.withdraw.notice(),
        c.withdraw.opened
          ? c.withdraw.render(s)
          : c.deposit.opened
            ? c.deposit.render(s)
            : c.payment.opened
              ? c.payment.render(s)
              : c.receive.opened || s.operations.some((o) => o.journal && o.type === 'redeem')
                ? c.receive.render(s, c.now)
                : null,
        mints(s.mints),
      ),
      column(nutzap(s.nutzapInfo), history(s.activity, c.now)),
    ),
  ].filter((n): n is HTMLDivElement => !!n);
}
