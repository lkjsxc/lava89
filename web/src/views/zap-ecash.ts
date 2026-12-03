import type { Author, ZapTarget } from '../engine/protocol.ts';
import type { WalletOperation, WalletState } from '../engine/wallet-types.ts';
import { h, replaceChildren } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { kv } from '../shared/storage.ts';
import { ability } from './can.ts';
import { plainName } from './parts.ts';
import type { ViewEnv } from './registry.ts';
import { amount, errorWords } from './wallet-parts.ts';
import { active, canPay, recoveryLine, satBalance, validAmount } from './wallet-pay-parts.ts';
import { zapSats } from './zap-receipts.ts';

const key = 'zap-payment-method';

export function createZapEcash(
  env: ViewEnv,
  target: ZapTarget,
  author: Author,
  changed: () => void,
  done: (amount: number, id: string, comment: string) => void,
) {
  const { engine } = env;
  let lease: { close(): void } | undefined;
  let state: WalletState | undefined;
  let quote: WalletOperation['nutzapQuote'];
  let quoteRequest: string | undefined;
  let quoteSeen = false;
  let mintSnapshot = '';
  let request: string | undefined;
  let operation: WalletOperation | undefined;
  let failure: WalletOperation['error'];
  let recovering = false;
  let preference = kv.get(key) === 'lightning' ? 'lightning' : 'ecash';
  const selected = () =>
    (recovering || !!request || !!failure || (quote?.balance ?? 0) > 0) && preference === 'ecash';
  const choose = (method: 'ecash' | 'lightning') => {
    if (request || recovering) return;
    preference = method;
    failure = undefined;
    kv.set(key, method);
    changed();
  };
  const buttons = (['ecash', 'lightning'] as const).map((method) =>
    h(
      'button',
      { type: 'button', class: 'chip', onclick: () => choose(method) },
      t(method === 'ecash' ? 'zap.ecash' : 'zap.lightning'),
    ),
  );
  const controls = h('div', { class: 'seg-ctl zap-method', hidden: true }, buttons);
  const balance = h('div', { class: 'zap-line muted', hidden: true });
  const recovery = h('div', { hidden: true });
  const compatible = (op: WalletOperation) =>
    target.k === 'event' &&
    op.sendTarget?.event === target.id &&
    op.sendTarget.recipient === author.pubkey;
  function sync(next: WalletState) {
    state = next;
    if (next.phase === 'ready') {
      const snapshot = JSON.stringify(next.mints);
      if (mintSnapshot !== snapshot) {
        quote = undefined;
        quoteSeen = false;
        quoteRequest = undefined;
        mintSnapshot = snapshot;
      }
    } else if (!request && !recovering && !failure) {
      quote = undefined;
      quoteSeen = false;
    }
    const op = next.operations.findLast((o) => o.type === 'send' && compatible(o));
    if (op && (op.id === request || op.journal || recovering)) {
      operation = op;
      recovering = !!op.journal;
      if (recovering) preference = 'ecash';
      if (op.phase === 'complete') {
        request = undefined;
        recovering = false;
        failure = undefined;
        if (op.paymentEvent && op.sendTarget) {
          done(op.sendTarget.amount, op.paymentEvent, op.sendTarget.comment ?? '');
          return;
        }
      } else if (!active(op)) {
        request = undefined;
        if (!recovering) failure = op.error ?? 'internal';
      }
    } else if (next.phase === 'ready' && !next.operations.some(active) && request) {
      request = undefined;
      failure = 'interrupted';
    }
    const received = next.operations.findLast((o) => o.nutzapQuote?.recipient === author.pubkey);
    if (received?.nutzapQuote && !request && !recovering) {
      quote = received.nutzapQuote;
      quoteSeen = true;
      quoteRequest = undefined;
    }
    if (!quoteSeen && !request && !recovering && canPay(next) && satBalance(next) > 0) {
      // One bounded lookup per visible lease; another tab's busy operation may have won the race.
      if (!quoteRequest || !next.operations.some((o) => o.id === quoteRequest && active(o))) {
        quoteRequest = engine.wallet?.command(engine.me(), {
          type: 'nutzap-quote',
          recipient: author.pubkey,
        });
      }
    }
    changed();
  }
  function start() {
    if (
      lease ||
      target.k !== 'event' ||
      engine.me() === author.pubkey ||
      ability(engine) !== 'ok' ||
      !engine.wallet
    )
      return;
    const signer = engine.accounts
      .get()
      .accounts.find((a) => a.author.pubkey === engine.me())?.signer;
    if (signer !== 'local' && signer !== 'remote') return;
    const owner = engine.me();
    lease = engine.wallet.watch(owner, (next) => {
      if (engine.me() === owner && env.visible.get() && ability(engine) === 'ok') sync(next);
    });
  }
  function pause() {
    lease?.close();
    lease = undefined;
    state = undefined;
    quoteRequest = undefined;
    quoteSeen = false;
    mintSnapshot = '';
    quote = undefined;
  }
  function reset() {
    pause();
    request = undefined;
    operation = undefined;
    failure = undefined;
    recovering = false;
    preference = kv.get(key) === 'lightning' ? 'lightning' : 'ecash';
  }
  function draw(sats: number, primary: HTMLButtonElement, note: HTMLElement) {
    const mode = selected();
    controls.hidden = !(quote?.balance || request || recovering || failure);
    buttons.forEach((button, i) => {
      const pressed = i === (mode ? 0 : 1);
      button.classList.toggle('on', pressed);
      button.setAttribute('aria-pressed', String(pressed));
      button.disabled = !!request || recovering;
    });
    balance.hidden = !mode || recovering;
    recovery.hidden = !mode || !recovering;
    if (!mode) return false;
    const valid = validAmount(String(sats));
    const over = valid && sats > (quote?.maxAmount ?? 0);
    const busy = !!request || recovering;
    const enabled = !busy && valid && !over && !!state && canPay(state) && ability(engine) === 'ok';
    primary.hidden = recovering;
    primary.disabled = !enabled;
    primary.classList.toggle('primary', enabled);
    primary.textContent = request
      ? t('wtab.send.sending')
      : valid
        ? t('zap.ecash.send', { amount: zapSats(sats * 1000) })
        : t('act.zap');
    replaceChildren(
      balance,
      h('div', null, t('wtab.send.balance', { amount: amount(quote?.balance ?? 0) + ' sats' })),
      over && !busy
        ? h('div', { class: 'wpartial' }, t('wtab.send.insufficient', { name: plainName(author) }))
        : null,
    );
    if (recovering && operation) {
      recovery.replaceChildren(
        recoveryLine(
          operation,
          (id) => {
            if (!request)
              request = engine.wallet?.command(engine.me(), { type: 'retry', operation: id });
            changed();
          },
          !!request,
        ),
      );
    }
    note.textContent = busy
      ? ''
      : failure === 'no-common-mint' || failure === 'invalid-recipient'
        ? t('wtab.send.noCommon', { name: plainName(author) })
        : failure === 'insufficient-funds'
          ? t('wtab.send.insufficient', { name: plainName(author) })
          : failure === 'fee-limit'
            ? t('wtab.send.fee')
            : failure
              ? t('wtab.pay.failed', { why: errorWords(failure) })
              : !valid
                ? t('zap.badAmount')
                : '';
    return true;
  }
  function submit(sats: number, comment: string) {
    if (
      !selected() ||
      target.k !== 'event' ||
      !lease ||
      !state ||
      !canPay(state) ||
      request ||
      recovering ||
      ability(engine) !== 'ok' ||
      !validAmount(String(sats)) ||
      sats > (quote?.maxAmount ?? 0)
    )
      return;
    failure = undefined;
    request = engine.wallet?.command(engine.me(), {
      type: 'send',
      recipient: author.pubkey,
      event: target.id,
      amount: sats,
      unit: 'sat',
      maxFee: 0,
      ...(comment ? { comment } : {}),
    });
    changed();
  }
  return {
    controls,
    balance,
    recovery,
    selected,
    draw,
    submit,
    start,
    pause,
    reset,
    clearFailure() {
      failure = undefined;
    },
    get busy() {
      return !!request || recovering;
    },
  };
}
