import type { Engine } from '../engine/client.ts';
import type { WalletOperation, WalletState } from '../engine/wallet-types.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { plainName } from './parts.ts';
import {
  active,
  amountField,
  canPay,
  failedLine,
  recoveryLine,
  satAmount,
  satBalance,
  statusLine,
  validAmount,
  type WalletDispatch,
} from './wallet-pay-parts.ts';
import { createWalletPerson } from './wallet-person.ts';

export function createWalletSend(engine: Engine, send: WalletDispatch, draw: () => void) {
  let opened = false;
  let value = '';
  let message = '';
  let request: string | undefined;
  let result: WalletOperation | undefined;
  let submitted: { amount: string; name: string } | undefined;
  let done: typeof submitted;
  const person = createWalletPerson(engine, draw);
  function clearForm() {
    person.reset();
    value = message = '';
  }
  function reset() {
    opened = false;
    request = result = submitted = done = undefined;
    clearForm();
  }
  function close() {
    opened = false;
    person.stop();
  }
  function sync(s: WalletState) {
    const op = s.operations.findLast((o) => o.type === 'send');
    if (!op) {
      if (s.phase === 'failed') request = undefined;
      result = undefined;
      return;
    }
    if (op.journal) opened = true;
    if (op.id === request || (submitted && result?.journal && op.phase === 'complete')) {
      if (op.phase === 'complete') {
        done = submitted;
        clearForm();
      }
      if (!active(op)) request = undefined;
      result = op;
    } else if (op.journal) result = op;
    else if (result?.journal) result = undefined;
  }
  function error(op: WalletOperation): HTMLElement {
    const name = submitted?.name ?? (person.picked ? plainName(person.picked) : '');
    const key =
      op.error === 'no-common-mint'
        ? 'wtab.send.noCommon'
        : op.error === 'insufficient-funds'
          ? 'wtab.send.insufficient'
          : op.error === 'fee-limit'
            ? 'wtab.send.fee'
            : undefined;
    return key ? statusLine(t(key, { name }), true) : failedLine(op.error);
  }
  function retry(operation: string) {
    if (!request) request = send({ type: 'retry', operation });
    draw();
  }
  function render(s: WalletState): HTMLElement {
    const balance = satBalance(s);
    const tooMuch = Number(value) > balance;
    const disabled = !!request || !canPay(s);
    const author = person.picked;
    const label =
      author && validAmount(value)
        ? t('wtab.send.action', { name: plainName(author), amount: satAmount(Number(value)) })
        : t('wtab.act.send');
    const submit = () => {
      if (request || disabled || !author || tooMuch || !validAmount(value)) return;
      done = result = undefined;
      submitted = { amount: satAmount(Number(value)), name: plainName(author) };
      request = send({
        type: 'send',
        recipient: author.pubkey,
        amount: Number(value),
        unit: 'sat',
        ...(message ? { comment: message } : {}),
      });
      person.stop();
      draw();
    };
    return h(
      'section',
      { class: 'wsec wreceive wpay' },
      h('h3', { class: 'wsec-h' }, t('wtab.act.send')),
      result?.journal
        ? recoveryLine(result, retry, !!request)
        : h(
            'div',
            { class: 'wreceive' },
            person.render(disabled),
            amountField(value, disabled, (v) => {
              value = v;
              draw();
            }),
            statusLine(t('wtab.send.balance', { amount: satAmount(balance) })),
            tooMuch ? statusLine(t('wtab.send.over'), true) : null,
            h(
              'label',
              { class: 'wfield' },
              t('wtab.send.message'),
              h('input', {
                type: 'text',
                value: message,
                disabled,
                'data-f': 'wallet-message',
                oninput: (e) => {
                  message = (e.currentTarget as HTMLInputElement).value;
                },
              }),
            ),
            h(
              'button',
              {
                class: 'btn primary',
                type: 'button',
                'data-f': 'wallet-send-submit',
                disabled: disabled || !author || tooMuch || !validAmount(value),
                onclick: submit,
              },
              request ? t('wtab.send.sending') : label,
            ),
            done ? statusLine(t('wtab.send.sent', done)) : null,
            result?.phase === 'failed' || result?.phase === 'unsupported' ? error(result) : null,
          ),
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
      return !!request || !!result?.journal;
    },
    toggle() {
      if (opened) close();
      else {
        opened = true;
        person.resume();
      }
      draw();
    },
  };
}
