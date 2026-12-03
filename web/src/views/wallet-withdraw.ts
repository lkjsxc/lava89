import type {
  WalletOperation,
  WalletState,
  WalletWithdrawAddress,
  WalletWithdrawQuote,
} from '../engine/wallet-types.ts';
import { t } from '../shared/i18n.ts';
import { active, satAmount, statusLine, type WalletDispatch } from './wallet-pay-parts.ts';
import { addressInput, inRange } from './wallet-withdraw-address.ts';

import { renderWithdraw } from './wallet-withdraw-render.ts';

export function createWalletWithdraw(send: WalletDispatch, draw: () => void) {
  let opened = false;
  let value = '';
  let request: string | undefined;
  let quoted = '';
  let provider: WalletWithdrawAddress | undefined;
  let amount = '';
  let comment = '';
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
    value = quoted = amount = comment = '';
    provider = undefined;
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
    timer = setTimeout(
      () => {
        quoted = value;
        request = send(
          addressInput(value)
            ? { type: 'withdraw-address', address: value }
            : { type: 'withdraw-quote', invoice: value },
        );
        draw();
      },
      addressInput(value) ? 650 : 350,
    );
  }
  function change(next: string) {
    value = next;
    provider = undefined;
    amount = comment = '';
    quote = result = done = undefined;
    schedule();
    draw();
  }
  function sync(s: WalletState) {
    const op = s.operations.findLast((o) => o.type.startsWith('withdraw'));
    if (!op) {
      if (s.phase === 'failed') request = undefined;
      if (!request) quote = undefined;
      return;
    }
    if (op.type !== 'withdraw') {
      if (op.id !== request || active(op)) return;
      request = undefined;
      if (value !== quoted) {
        schedule();
        return;
      }
      provider =
        op.withdrawAddress ?? (op.type === 'withdraw-address-quote' ? provider : undefined);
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
      value = quoted = amount = comment = '';
      provider = undefined;
      quote = undefined;
      opened = recovery = authorized = false;
    } else if (op.phase === 'failed') {
      recovery = false;
      quote = undefined;
    }
  }
  function getInvoice() {
    if (
      request ||
      !provider ||
      !inRange(provider, amount) ||
      comment.length > provider.commentAllowed
    )
      return;
    if (
      provider.expiresAt <= Date.now() ||
      (result?.type === 'withdraw-address-quote' && !result.withdrawAddress)
    ) {
      provider = quote = result = undefined;
      schedule();
      draw();
      return;
    }
    quoted = value;
    quote = result = undefined;
    request = send({
      type: 'withdraw-address-quote',
      address: value,
      amount: Number(amount),
      comment,
    });
    draw();
  }
  function requote() {
    if (request) return;
    if (provider && result?.type === 'withdraw-address-quote' && provider.expiresAt > Date.now()) {
      getInvoice();
      return;
    }
    provider = quote = result = undefined;
    schedule();
    draw();
  }
  function changeField(field: 'amount' | 'comment', next: string) {
    if (field === 'amount') amount = next;
    else comment = next;
    quote = result = undefined;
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
  function render(s: WalletState): HTMLElement {
    clearTimeout(expiryTimer);
    const pending = result?.journal;
    if (quote && !pending && quote.expiresAt > Date.now()) {
      const left = quote.expiresAt - Date.now();
      expiryTimer = setTimeout(draw, Math.max(1, left % 60_000 || 60_000));
    }
    return renderWithdraw(s, {
      value,
      request,
      provider,
      amount,
      comment,
      quote,
      result,
      authorized,
      recovery,
      clipboard,
      change,
      changeField,
      getInvoice,
      requote,
      retry,
      paste: async () => {
        try {
          change(await navigator.clipboard.readText());
        } catch {
          clipboard = false;
          draw();
        }
      },
      submit: (q) => {
        request = send({ type: 'withdraw', operation: q.operation });
        authorized = !!request;
        result = undefined;
        draw();
      },
    });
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
