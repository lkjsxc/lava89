import type { WalletOperation, WalletState, WalletWithdrawQuote } from '../engine/wallet-types.ts';
import { h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import { mintName } from './wallet-parts.ts';
import {
  active,
  canPay,
  failedLine,
  satAmount,
  statusLine,
  type WalletDispatch,
} from './wallet-pay-parts.ts';

const errors: Partial<Record<NonNullable<WalletOperation['error']>, Key>> = {
  'invalid-invoice': 'wtab.withdraw.invalid',
  'invoice-expired': 'wtab.withdraw.invoiceExpired',
  'invoice-no-amount': 'wtab.withdraw.noAmount',
  'invoice-network': 'wtab.withdraw.network',
  'insufficient-funds': 'wtab.withdraw.over',
  'quote-expired': 'wtab.withdraw.expired',
  'payment-failed': 'wtab.withdraw.failed',
};

export function createWalletWithdraw(send: WalletDispatch, draw: () => void) {
  let opened = false;
  let value = '';
  let request: string | undefined;
  let quoted = '';
  let quote: WalletWithdrawQuote | undefined;
  let result: WalletOperation | undefined;
  let done: WalletOperation | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let expiryTimer: ReturnType<typeof setTimeout> | undefined;
  let clipboard = typeof navigator.clipboard?.readText === 'function';
  let recovery = false;
  let authorized = false;
  const stop = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  function reset() {
    stop();
    clearTimeout(expiryTimer);
    opened = recovery = authorized = false;
    value = quoted = '';
    request = quote = result = done = undefined;
  }
  function close() {
    opened = false;
    clearTimeout(expiryTimer);
    stop();
  }
  function schedule() {
    stop();
    if (!opened || request || !value.trim() || result?.journal) return;
    timer = setTimeout(() => {
      quoted = value;
      request = send({ type: 'withdraw-quote', invoice: value });
      draw();
    }, 350);
  }
  function change(next: string) {
    value = next;
    quote = result = done = undefined;
    schedule();
    draw();
  }
  function sync(s: WalletState) {
    const op = s.operations.findLast((o) => o.type === 'withdraw' || o.type === 'withdraw-quote');
    if (!op) {
      if (s.phase === 'failed') request = undefined;
      if (!request) quote = undefined;
      return;
    }
    if (op.type === 'withdraw-quote') {
      if (op.id !== request || active(op)) return;
      request = undefined;
      if (value !== quoted) {
        schedule();
        return;
      }
      quote = op.withdrawQuote;
      result = op;
      return;
    }
    if (op.journal && !result?.journal && op.id !== request) {
      recovery = true;
      opened = true;
    }
    if (op.id !== request && !op.journal && !result?.journal) return;
    result = op;
    quote = op.withdrawQuote ?? quote;
    if (op.withdrawQuote && !value) value = op.withdrawQuote.invoice;
    if (!active(op) || op.phase === 'pending') {
      request = undefined;
      authorized = false;
    }
    if (op.phase === 'complete') {
      done = op;
      value = quoted = '';
      quote = undefined;
      opened = recovery = authorized = false;
    } else if (op.phase === 'failed') {
      recovery = false;
      quote = undefined;
    }
  }
  function requote() {
    if (request) return;
    quote = result = undefined;
    schedule();
    draw();
  }
  function retry(operation: string) {
    if (!request) request = send({ type: 'retry', operation });
    draw();
  }
  const notice = () =>
    done?.withdrawQuote && done.fee !== undefined && !opened
      ? statusLine(
          t('wtab.withdraw.paid', {
            amount: satAmount(done.withdrawQuote.amount),
            fee: satAmount(done.fee),
          }),
        )
      : null;
  function summary(q: WalletWithdrawQuote): HTMLElement {
    const row = (label: Key, n: number) => [h('dt', null, t(label)), h('dd', null, satAmount(n))];
    return h(
      'dl',
      { class: 'wkv' },
      ...row('wtab.pay.amount', q.amount),
      ...row('wtab.withdraw.networkFee', q.networkFee),
      ...(q.mintFee ? row('wtab.withdraw.mintFee', q.mintFee) : []),
      ...row('wtab.withdraw.total', q.amount + q.networkFee + q.mintFee),
    );
  }
  function render(s: WalletState): HTMLElement {
    clearTimeout(expiryTimer);
    const pending = result?.journal;
    if (quote && !pending && quote.expiresAt > Date.now()) {
      const left = quote.expiresAt - Date.now();
      expiryTimer = setTimeout(draw, Math.max(1, left % 60_000 || 60_000));
    }
    const paying = authorized && !!request && !recovery;
    const expired = !!quote && (Date.now() >= quote.expiresAt || result?.error === 'quote-expired');
    const over =
      !!quote &&
      (!quote.affordable ||
        (s.mints.find((m) => m.url === quote?.mint && m.unit === 'sat')?.available ?? 0) <
          quote.amount + quote.networkFee + quote.mintFee);
    const error = result?.error;
    const errorKey = error && errors[error];
    const canSubmit = !!quote && !expired && !over && !request && canPay(s);
    const disabled = !!pending || paying;
    const invoice = h('textarea', {
      rows: 3,
      disabled,
      id: 'wallet-withdraw-invoice',
      'data-f': 'wallet-withdraw-invoice',
      maxlength: 8192,
      'aria-label': t('wtab.withdraw.invoice'),
      oninput: (e) => change((e.currentTarget as HTMLTextAreaElement).value),
    });
    invoice.value = value;
    return h(
      'section',
      { class: 'wpay wreceive wwithdraw' },
      h(
        'div',
        { class: 'wreceive-head' },
        h('label', { for: 'wallet-withdraw-invoice', class: 'wfield' }, t('wtab.withdraw.invoice')),
        clipboard
          ? h(
              'button',
              {
                type: 'button',
                class: 'btn',
                disabled,
                'data-f': 'wallet-withdraw-paste',
                onclick: async () => {
                  try {
                    change(await navigator.clipboard.readText());
                  } catch {
                    clipboard = false;
                    draw();
                  }
                },
              },
              t('wtab.withdraw.paste'),
            )
          : null,
      ),
      invoice,
      statusLine(t('wtab.withdraw.help')),
      quote ? h('p', { class: 'wline muted' }, mintName(quote.mint)) : null,
      quote ? summary(quote) : null,
      quote?.description ? statusLine(quote.description) : null,
      quote && !expired && !pending
        ? statusLine(
            t('wtab.withdraw.expires', {
              minutes: Math.ceil((quote.expiresAt - Date.now()) / 60_000),
            }),
          )
        : null,
      quote ? statusLine(t('wtab.withdraw.change')) : null,
      pending && result?.phase === 'pending'
        ? statusLine(t('wtab.withdraw.pending'))
        : pending && (recovery || result?.phase === 'interrupted')
          ? statusLine(t('wtab.withdraw.recovery'))
          : paying || (pending && result?.phase === 'swapping')
            ? statusLine(t('wtab.withdraw.paying'))
            : request
              ? statusLine(t('wtab.withdraw.quoting'))
              : expired
                ? statusLine(t('wtab.withdraw.expired'), true)
                : over
                  ? statusLine(t('wtab.withdraw.over'), true)
                  : errorKey
                    ? statusLine(t(errorKey), true)
                    : error
                      ? failedLine(error)
                      : null,
      pending && result?.phase !== 'swapping'
        ? h(
            'button',
            {
              class: 'btn',
              disabled: !!request,
              type: 'button',
              'data-f': 'wallet-withdraw-retry',
              onclick: () => retry(pending.operation),
            },
            t(result?.phase === 'pending' ? 'wtab.deposit.check' : 'wtab.receive.retry'),
          )
        : null,
      !pending && (expired || error === 'quote-expired' || error === 'payment-failed')
        ? h(
            'button',
            { class: 'btn', type: 'button', 'data-f': 'wallet-withdraw-requote', onclick: requote },
            t('wtab.withdraw.requote'),
          )
        : null,
      !pending && !expired && error !== 'quote-expired' && error !== 'payment-failed'
        ? h(
            'button',
            {
              class: 'btn primary',
              type: 'button',
              disabled: !canSubmit,
              'data-f': 'wallet-withdraw-submit',
              onclick: () => {
                if (!canSubmit || !quote) return;
                request = send({ type: 'withdraw', operation: quote.operation });
                authorized = !!request;
                result = undefined;
                draw();
              },
            },
            quote
              ? t('wtab.withdraw.action', { amount: satAmount(quote.amount) })
              : t('wtab.act.withdraw'),
          )
        : null,
    );
  }
  return {
    get opened() {
      return opened;
    },
    get busy() {
      return !!request;
    },
    reset,
    close,
    sync,
    render,
    notice,
    toggle() {
      if (opened) close();
      else {
        opened = true;
        done = undefined;
        if (!quote && !result) schedule();
      }
      draw();
    },
  };
}
