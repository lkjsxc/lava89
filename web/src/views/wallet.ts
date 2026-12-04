// The Wallet tab (owner, 2026-12-03: a main page for the NIP-60/61 wallet, native, not a napplet). It reads what the
// engine's wallet watch knows and says how far that reads: state-checked amounts apart from pending and unchecked,
// partial reads, the signer, explicit setup and redemption. It draws no secret or proof; refresh is a read.
import type { WalletCommand, WalletState } from '../engine/wallet-types.ts';
import { h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import { loadViewState, saveViewState } from '../shared/view-state.ts';
import { ability } from './can.ts';
import type { ViewEnv } from './registry.ts';
import { blocked, walletBody } from './wallet-body.ts';
import { createWalletDeposit } from './wallet-deposit.ts';
import { createWalletHub, type WalletScope } from './wallet-hub.ts';
import { errorWords, type WalletSigner } from './wallet-parts.ts';
import { createWalletReceive } from './wallet-receive.ts';
import { createWalletSend } from './wallet-send.ts';
import { createWalletSetup } from './wallet-setup.ts';
import { createWalletWithdraw } from './wallet-withdraw.ts';

const BUSY = new Set(['queued', 'discovering', 'signing', 'checking', 'swapping', 'publishing']);

export function mountWallet(el: HTMLElement, env: ViewEnv): () => void {
  const { engine } = env;
  el.classList.add('pad', 'walletv', 'hub', 'hub-list');
  const view = loadViewState<{ scope?: WalletScope }>(env.instance);
  view.scope = view.scope === 'mints' ? 'mints' : 'activity';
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
  const meta = h('div', { class: 'wmeta' }, head, status);
  const body = h('div', { class: 'wbody' });
  function send(command: WalletCommand): string | undefined {
    const account = engine.me();
    if (
      account &&
      lease &&
      leaseFor === account &&
      env.visible.get() &&
      ability(engine) === 'ok' &&
      !disposed
    )
      return engine.wallet?.command(account, command);
  }
  const setup = createWalletSetup(send, draw);
  const receive = createWalletReceive(send, draw);
  const deposit = createWalletDeposit(send, draw);
  const payment = createWalletSend(engine, send, draw);
  const withdraw = createWalletWithdraw(send, draw);
  function toggle(which: 'receive' | 'deposit' | 'send' | 'withdraw'): void {
    const chosen =
      which === 'receive'
        ? receive
        : which === 'deposit'
          ? deposit
          : which === 'send'
            ? payment
            : withdraw;
    for (const section of [receive, deposit, payment, withdraw])
      if (section !== chosen) section.close();
    chosen.toggle();
  }
  const hub = createWalletHub(
    env,
    (next) => {
      view.scope = next;
      saveViewState(env.instance, view);
      draw();
    },
    toggle,
  );
  const ctx = () => ({
    ability: ability(engine),
    signer: signer(),
    now: Date.now(),
    scope: view.scope ?? 'activity',
    meta,
    signIn: () => env.open('account'),
    setup,
    receive,
    deposit,
    payment,
    withdraw,
    toggle,
  });
  const op = () => state?.operations.findLast((o) => o.type === 'refresh');
  const busy = () =>
    setup.busy ||
    receive.busy ||
    deposit.busy ||
    payment.busy ||
    withdraw.busy ||
    !!state?.operations.some((o) => BUSY.has(o.phase));
  function ask(): void {
    const account = engine.me();
    if (account && lease && state?.phase !== 'loading' && !busy()) {
      setup.reset();
      send({ type: 'refresh' });
      draw();
    }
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
    const canAct =
      !!state &&
      !blocked(c) &&
      state.setup === 'configured' &&
      (state.phase === 'ready' || state.phase === 'partial');
    hub.update(
      c.scope,
      c.ability === 'signed-out' || state?.phase === 'signed-out' || !!blocked(c),
      canAct,
      receive.opened,
      payment.opened,
    );
    // What the tab shows, for tests and screenshots to wait on.
    el.dataset.phase =
      c.ability === 'signed-out'
        ? 'signed-out'
        : blocked(c)
          ? 'blocked'
          : (state?.phase ?? 'loading');
    const held = document.activeElement;
    const f = held instanceof HTMLElement && body.contains(held) ? held.dataset.f : undefined;
    const idx =
      f &&
      [...body.querySelectorAll('[data-f]')]
        .filter((n) => (n as HTMLElement).dataset.f === f)
        .indexOf(held!);
    const selection =
      (held instanceof HTMLInputElement && held.type === 'text') ||
      held instanceof HTMLTextAreaElement
        ? ([held.selectionStart, held.selectionEnd] as const)
        : undefined;
    body.replaceChildren(...walletBody(state, c));
    if (f) {
      const replacement = [...body.querySelectorAll<HTMLElement>('[data-f]')].filter(
        (n) => n.dataset.f === f,
      )[Number(idx)];
      if (replacement && !replacement.hasAttribute('disabled')) {
        replacement.focus({ preventScroll: true });
        if (
          selection &&
          (replacement instanceof HTMLInputElement || replacement instanceof HTMLTextAreaElement)
        )
          replacement.setSelectionRange(selection[0], selection[1]);
      }
    }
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
      setup.reset();
      receive.reset();
      deposit.reset();
      payment.reset();
      withdraw.reset();
    }
    if (want && !lease && engine.wallet) {
      leaseFor = account;
      lease = engine.wallet.watch(account, (next) => {
        if (
          next.phase === 'signed-out' ||
          next.account !== account ||
          (next.phase === 'loading' && !next.operations.length)
        ) {
          setup.reset();
          receive.reset();
          deposit.reset();
          payment.reset();
          withdraw.reset();
        }
        state = next;
        setup.sync(next);
        receive.sync(next);
        deposit.sync(next);
        payment.sync(next);
        withdraw.sync(next);
        const journal = next.operations.findLast((o) => o.journal);
        if (journal?.type === 'withdraw') {
          receive.close();
          deposit.close();
          payment.close();
        } else if (journal?.type === 'deposit') {
          withdraw.close();
          receive.close();
          payment.close();
        } else if (journal?.type === 'send') {
          withdraw.close();
          receive.close();
          deposit.close();
        } else if (journal?.type === 'redeem') {
          withdraw.close();
          deposit.close();
          payment.close();
        }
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
  el.append(hub.root, body);
  follow();
  return () => {
    disposed = true;
    for (const off of offs) off();
    lease?.close();
    deposit.reset();
    payment.reset();
    withdraw.reset();
    el.replaceChildren();
  };
}
