// The Wallet tab (owner, 2026-12-03: a main page for the NIP-60/61 wallet, native, not a napplet). It reads what the
// engine's wallet watch knows and says how far that reads: state-checked amounts apart from pending and unchecked,
// partial reads, the signer. It draws no secret or proof (the state has none) and sends no money command; refresh is
// a read.
import type { WalletState } from '../engine/wallet-types.ts';
import { h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import { ability } from './can.ts';
import type { ViewEnv } from './registry.ts';
import { blocked, walletBody } from './wallet-body.ts';
import { errorWords, type WalletSigner } from './wallet-parts.ts';

const BUSY = new Set(['queued', 'discovering', 'signing', 'checking']);

export function mountWallet(el: HTMLElement, env: ViewEnv): () => void {
  const { engine } = env;
  el.classList.add('pad', 'walletv');
  el.tabIndex = -1;
  let state: WalletState | undefined;
  let lease: { close(): void } | undefined;
  let leaseFor = '';
  let disposed = false;
  const signer = (): WalletSigner | undefined => {
    const row = engine.accounts.get().accounts.find((a) => a.author.pubkey === engine.me());
    return row?.signer;
  };
  const refresh = h(
    'button',
    { class: 'btn', type: 'button', 'data-f': 'wallet-refresh', onclick: () => ask() },
    t('wtab.refresh'),
  );
  const who = h('span', { class: 'wsigner' });
  const status = h('p', { class: 'wline muted wstatus', role: 'status' });
  const head = h('div', { class: 'whead' }, who, refresh);
  const body = h('div', { class: 'wbody' });
  const ctx = () => ({
    ability: ability(engine),
    signer: signer(),
    now: Date.now(),
    signIn: () => env.open('account'),
  });
  const op = () => state?.operations.findLast((o) => o.type === 'refresh');
  const busy = () => !!op() && BUSY.has(op()?.phase ?? '');
  function ask(): void {
    const account = engine.me();
    if (account && lease && !busy()) engine.wallet?.command(account, { type: 'refresh' });
  }
  function drawHead(c: ReturnType<typeof ctx>): void {
    const open = c.ability === 'ok' && !!c.signer && !blocked(c) && state?.phase !== 'signed-out';
    who.replaceChildren(
      ...(c.signer && c.ability !== 'signed-out'
        ? [
            h('span', { class: 'muted' }, `${t('wtab.signer')}: `),
            t(`wtab.signer.${c.signer}` as Key),
          ]
        : []),
    );
    head.hidden = !open && c.ability === 'signed-out';
    refresh.hidden = !open;
    refresh.setAttribute('aria-disabled', String(!lease || state?.phase === 'loading' || busy()));
    refresh.setAttribute('aria-busy', String(busy()));
    const o = op();
    const text =
      o && BUSY.has(o.phase)
        ? t(`wtab.op.${o.phase}` as Key)
        : o?.phase === 'failed'
          ? t('wtab.op.failed', { why: errorWords(o.error) })
          : c.signer === 'remote' && open
            ? t('wtab.remote.note')
            : '';
    status.textContent = text;
    status.hidden = !text;
  }
  function draw(): void {
    if (disposed) return;
    const c = ctx();
    drawHead(c);
    // What the tab shows, for tests and screenshots to wait on.
    el.dataset.phase =
      c.ability === 'signed-out'
        ? 'signed-out'
        : blocked(c)
          ? 'blocked'
          : (state?.phase ?? 'loading');
    body.replaceChildren(...walletBody(state, c));
  }
  /** One watch while the tab is in front, for the active account when its signer can open the wallet. */
  function follow(): void {
    const account = engine.me();
    const c = ctx();
    const want = env.visible.get() && !!account && c.ability === 'ok' && !!c.signer && !blocked(c);
    if (lease && (!want || leaseFor !== account)) {
      lease.close();
      lease = undefined;
      leaseFor = '';
      state = undefined;
    }
    if (want && !lease && engine.wallet) {
      leaseFor = account;
      lease = engine.wallet.watch(account, (next) => {
        state = next;
        draw();
      });
    }
    draw();
  }
  const offs = [
    engine.accounts.subscribe(follow),
    engine.info.subscribe(follow),
    env.visible.subscribe(follow),
  ];
  el.append(head, status, body);
  follow();
  return () => {
    disposed = true;
    for (const off of offs) off();
    lease?.close();
    el.replaceChildren();
  };
}
