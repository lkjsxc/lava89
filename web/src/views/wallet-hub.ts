import type { WalletMint, WalletState } from '../engine/wallet-types.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { openMenu } from '../wm/menus.ts';
import { hubHeader, hubTab } from './hub.ts';
import type { ViewEnv } from './registry.ts';
import { amount, mintName, totals } from './wallet-parts.ts';

export type WalletScope = 'activity' | 'mints';
type Payment = 'receive' | 'send' | 'deposit' | 'withdraw';
const actions: readonly Payment[] = ['receive', 'send', 'deposit', 'withdraw'];
const actionText = (action: Payment): string =>
  t(action === 'deposit' ? 'wtab.hub.deposit' : `wtab.act.${action}`);

export function walletWelcome(signIn: () => void): HTMLElement {
  return h(
    'section',
    { class: 'wfirst' },
    h('p', null, t('wtab.hub.welcome')),
    h(
      'ul',
      null,
      actions.map((action) =>
        h(
          'li',
          null,
          // What the wallet does once signed in, as words: these were buttons that could never be pressed.
          h(
            'span',
            { class: 'wfirst-action' },
            actionText(action),
            h('span', { class: 'muted' }, t('wtab.hub.signInToUse')),
          ),
        ),
      ),
    ),
    h(
      'button',
      { class: 'btn primary', type: 'button', 'data-f': 'wallet-sign-in', onclick: signIn },
      t('wtab.signIn'),
    ),
  );
}

export function createWalletHub(
  env: ViewEnv,
  choose: (scope: WalletScope) => void,
  toggle: (which: Payment) => void,
) {
  const tabs = (['activity', 'mints'] as const).map((scope) => {
    const tab = hubTab(scope, `wtab.hub.${scope}`, () => choose(scope));
    tab.dataset.f = `wallet-scope-${scope}`;
    return tab;
  });
  const payment = (action: 'receive' | 'send') =>
    h(
      'button',
      {
        class: action === 'receive' ? 'btn primary' : 'btn',
        type: 'button',
        'data-f': `wallet-${action}`,
        onclick: () => toggle(action),
      },
      actionText(action),
    );
  const receive = payment('receive');
  const send = payment('send');
  const more = h(
    'button',
    {
      class: 'btn woverflow',
      type: 'button',
      'data-f': 'wallet-more',
      'aria-label': t('act.more'),
      onclick: () =>
        openMenu(
          env.layer,
          more,
          (['deposit', 'withdraw'] as const).map((which) => ({
            label: actionText(which),
            run: () => toggle(which),
          })),
          { end: true },
        ),
    },
    icon('more'),
  );
  const root = hubHeader('view.wallet', tabs, receive, send, more);
  return {
    root,
    update(
      scope: WalletScope,
      signedOut: boolean,
      canAct: boolean,
      receiving: boolean,
      sending: boolean,
    ) {
      root.hidden = signedOut;
      for (const tab of tabs) {
        const on = tab.dataset.section === scope;
        tab.classList.toggle('on', on);
        tab.setAttribute('aria-selected', String(on));
      }
      for (const button of [receive, send, more]) button.hidden = !canAct;
      receive.setAttribute('aria-expanded', String(receiving));
      send.setAttribute('aria-expanded', String(sending));
    },
  };
}

function pill(mint: WalletMint): HTMLElement {
  return h(
    'span',
    { class: 'wmint-pill' },
    mintName(mint.url),
    mint.verification === 'verified'
      ? `${amount(mint.available)} ${mint.unit}`
      : t('wtab.mint.notChecked'),
  );
}

export function walletBalance(
  state: WalletState,
  claim: () => void,
  meta: HTMLElement,
): HTMLElement {
  const pending = state.incoming?.filter((row) => row.phase !== 'redeemed') ?? [];
  return h(
    'div',
    { class: 'wbalance' },
    totals(state.mints),
    state.mints.length ? h('div', { class: 'wmint-pills' }, state.mints.map(pill)) : null,
    pending.length
      ? h(
          'div',
          { class: 'wclaim' },
          h(
            'span',
            { class: 'muted' },
            t(pending.length === 1 ? 'wtab.hub.pending1' : 'wtab.hub.pending', {
              n: pending.length,
            }),
          ),
          h(
            'button',
            { class: 'btn', type: 'button', 'data-f': 'wallet-claim', onclick: claim },
            t('wtab.hub.claim'),
          ),
        )
      : null,
    meta,
  );
}
