// Which of the Wallet tab's states is drawn: what is true about the account and the wallet read, in this order.
import type { WalletState } from '../engine/wallet-types.ts';
import { h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import type { Ability } from './can.ts';
import {
  errorWords,
  history,
  mints,
  nutzap,
  offActions,
  totals,
  type WalletSigner,
} from './wallet-parts.ts';

export type WalletCtx = {
  readonly ability: Ability;
  readonly signer?: WalletSigner;
  readonly now: number;
  signIn(): void;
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
  if (!s || s.phase === 'loading') return [state(t('wtab.loading'))];
  if (s.phase === 'failed') return [state(t('wtab.failed', { why: errorWords(s.error) }))];
  if (s.phase === 'needs-setup')
    return [
      state(t(s.setup === 'invalid' ? 'wtab.setup.invalid' : 'wtab.setup.missing')),
      offActions('setup'),
    ];
  const partial = s.phase === 'partial' || s.discovery === 'partial';
  const column = (...nodes: (HTMLElement | null)[]) =>
    h('div', { class: 'wcol' }, ...nodes.filter((n): n is HTMLElement => !!n));
  return [
    partial ? h('p', { class: 'wline wpartial', role: 'status' }, t('wtab.partial')) : null,
    h(
      'div',
      { class: 'wcols' },
      column(totals(s.mints), mints(s.mints)),
      column(nutzap(s.nutzapInfo), history(s.activity, c.now)),
    ),
    offActions('receive', 'send'),
  ].filter((n): n is HTMLElement => !!n);
}
