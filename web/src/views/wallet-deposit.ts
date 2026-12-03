import type { WalletOperation, WalletState } from '../engine/wallet-types.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { amount, mintName } from './wallet-parts.ts';
import {
  active,
  amountField,
  canPay,
  failedLine,
  recoveryLine,
  satAmount,
  statusLine,
  validAmount,
  type WalletDispatch,
} from './wallet-pay-parts.ts';
import { invoiceHandoff } from './zap-invoice.ts';

export function createWalletDeposit(send: WalletDispatch, draw: () => void) {
  let opened = false;
  let value = '';
  let mint = '';
  let request: string | undefined;
  let previous: WalletOperation | undefined;
  let dismissed: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let handoff: { invoice: string; node: HTMLElement } | undefined;
  const stop = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  function reset() {
    stop();
    opened = false;
    value = mint = '';
    request = dismissed = undefined;
    previous = undefined;
    handoff = undefined;
  }
  function close() {
    opened = false;
    stop();
  }
  function sync(s: WalletState) {
    const op = s.operations.findLast((o) => o.type === 'deposit' || o.type === 'check');
    if (!op) {
      if (s.phase === 'failed') request = undefined;
      previous = undefined;
      return;
    }
    if (op.id === dismissed) return;
    const wasOurs = !!request || !!previous?.journal || !!previous?.quote;
    previous = op;
    if (op.phase === 'complete') {
      if (wasOurs) reset();
      return;
    }
    if (op.journal || op.quote || op.id === request) opened = true;
    if (!active(op) || op.phase === 'awaiting-payment') request = undefined;
  }
  function renew() {
    dismissed = previous?.id;
    previous = undefined;
    handoff = undefined;
    draw();
  }
  function invoice(s: WalletState, op: WalletOperation): HTMLElement {
    const q = op.quote!;
    const remaining = q.expiresAt - Date.now();
    const expired = op.error === 'quote-expired' || remaining <= 0;
    stop();
    const adding = op.phase === 'swapping' || op.phase === 'publishing';
    const stored = op.journal && op.journal.phase !== 'prepared';
    if (expired && !adding && (op.phase === 'interrupted' || !stored)) {
      // A retained journal can still settle late. Never promise an unpaid outcome or discard it.
      const settled = !op.journal && op.error === 'quote-expired';
      return h(
        'div',
        { class: 'wreceive' },
        statusLine(t('zap.expired')),
        settled ? statusLine(t('wtab.deposit.uncharged')) : null,
        h(
          'button',
          {
            class: 'btn',
            type: 'button',
            'data-f': 'wallet-new-invoice',
            disabled: !settled || !!request || !!op.journal,
            onclick: renew,
          },
          t('zap.newInvoice'),
        ),
        op.journal || !settled ? check(q.operation) : null,
      );
    }
    const waiting = !adding && op.phase !== 'interrupted';
    if (waiting && handoff?.invoice !== q.invoice) {
      handoff = {
        invoice: q.invoice,
        node: invoiceHandoff(
          q,
          () =>
            opened &&
            previous?.quote?.invoice === q.invoice &&
            previous.phase !== 'interrupted' &&
            previous.phase !== 'swapping' &&
            previous.phase !== 'publishing' &&
            Date.now() < q.expiresAt,
          undefined,
          true,
        ),
      };
    }
    if (waiting) timer = setTimeout(draw, Math.min(remaining, 60_000));
    return h(
      'div',
      { class: 'wreceive' },
      statusLine(
        adding
          ? t('wtab.deposit.adding', { amount: satAmount(q.amount) })
          : t('wtab.deposit.waiting', {
              amount: amount(q.amount),
              minutes: Math.ceil(remaining / 60_000),
            }),
      ),
      waiting ? (handoff?.node ?? null) : null,
      h(
        'div',
        { class: 'wform wline muted' },
        mintName(q.mint),
        waiting ? check(q.operation) : null,
      ),
      op.phase === 'interrupted' ? recoveryLine(op, retry, !!request) : null,
      s.phase === 'failed' ? failedLine(s.error) : null,
    );
  }
  function retry(operation: string) {
    if (!request) request = send({ type: 'retry', operation });
    draw();
  }
  function check(operation: string): HTMLElement {
    return h(
      'button',
      {
        class: 'lnk',
        type: 'button',
        'data-f': 'wallet-check',
        disabled: !!request || previous?.phase === 'checking',
        onclick: () => {
          if (!request) request = send({ type: 'check', operation });
          draw();
        },
      },
      t('wtab.deposit.check'),
    );
  }
  function render(s: WalletState): HTMLElement {
    const op = previous;
    const mints = s.nutzapInfo.mints.filter((m) => m.units.includes('sat'));
    if (!mints.some((m) => m.url === mint)) mint = mints[0]?.url ?? '';
    const disabled = !canPay(s) || !!request;
    const form = () =>
      h(
        'div',
        { class: 'wreceive' },
        mints.length === 1
          ? h('span', { class: 'wline muted' }, mintName(mint))
          : h(
              'div',
              { class: 'zap-amounts wmint-picks' },
              ...mints.map((m) =>
                h(
                  'button',
                  {
                    class: 'btn',
                    type: 'button',
                    'aria-pressed': m.url === mint,
                    disabled,
                    'data-f': 'wallet-deposit-mint',
                    onclick: () => {
                      mint = m.url;
                      draw();
                    },
                  },
                  mintName(m.url),
                ),
              ),
            ),
        amountField(value, disabled, (v) => {
          value = v;
          draw();
        }),
        h(
          'button',
          {
            class: 'btn primary',
            type: 'button',
            'data-f': 'wallet-get-invoice',
            disabled: disabled || !mint || !validAmount(value),
            onclick: () => {
              if (!disabled && !request && validAmount(value)) {
                previous = undefined;
                request = send({ type: 'deposit', mint, amount: Number(value) });
                draw();
              }
            },
          },
          t('wtab.deposit.invoice'),
        ),
        op?.phase === 'failed' ? failedLine(op.error) : null,
        request ? statusLine(t('wtab.op.queued')) : null,
      );
    return h(
      'section',
      { class: 'wsec wreceive wpay' },
      h('h3', { class: 'wsec-h' }, t('wtab.act.deposit')),
      op?.quote && op.phase !== 'complete'
        ? invoice(s, op)
        : op?.journal
          ? recoveryLine(op, retry, !!request)
          : form(),
    );
  }
  return {
    reset,
    close,
    sync,
    render,
    get opened() {
      return opened;
    },
    get busy() {
      return !!request || !!previous?.journal;
    },
    toggle() {
      if (opened) close();
      else opened = true;
      draw();
    },
  };
}
