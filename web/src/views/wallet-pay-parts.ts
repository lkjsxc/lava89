import type { WalletCommand, WalletOperation, WalletState } from '../engine/wallet-types.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { amount, errorWords } from './wallet-parts.ts';

export type WalletDispatch = (command: WalletCommand) => string | undefined;
export const active = (o: WalletOperation): boolean =>
  !['complete', 'failed', 'interrupted', 'unsupported'].includes(o.phase);
export const canPay = (s: WalletState): boolean =>
  s.phase === 'ready' &&
  s.discovery === 'complete' &&
  s.nutzapInfo.phase === 'ready' &&
  !s.operations.some((o) => active(o) || !!o.journal);
export const satAmount = (n: number): string => amount(n) + ' sat';
export const validAmount = (raw: string): boolean =>
  /^\d+$/.test(raw) &&
  Number.isSafeInteger(Number(raw)) &&
  Number(raw) >= 1 &&
  Number(raw) <= 2 ** 40;
export const satBalance = (s: WalletState): number =>
  s.mints
    .filter((m) => m.unit === 'sat' && m.verification === 'verified')
    .reduce((n, m) => n + m.available, 0);
export const statusLine = (text: string, error = false): HTMLElement =>
  h('p', { class: 'wline' + (error ? ' wpartial' : ' muted'), role: 'status' }, text);
export const failedLine = (error: WalletOperation['error']): HTMLElement =>
  statusLine(t('wtab.pay.failed', { why: errorWords(error) }), true);
export function amountField(
  value: string,
  disabled: boolean,
  change: (v: string) => void,
): HTMLElement {
  const input = h('input', {
    type: 'number',
    min: 1,
    max: 2 ** 40,
    step: 1,
    inputmode: 'numeric',
    value,
    disabled,
    'data-f': 'wallet-amount',
    'aria-label': t('wtab.pay.amount'),
    oninput: (e) => change((e.currentTarget as HTMLInputElement).value),
  });
  return h(
    'label',
    { class: 'wfield' },
    t('wtab.pay.amount'),
    h('span', { class: 'wform' }, input, 'sat'),
  );
}
export function recoveryLine(
  op: WalletOperation,
  retry: (operation: string) => void,
  busy: boolean,
): HTMLElement {
  return h(
    'div',
    { class: 'wreceive' },
    statusLine(t(op.type === 'send' ? 'wtab.send.recovery' : 'wtab.deposit.recovery')),
    op.phase === 'interrupted' && op.retryable && op.journal
      ? h(
          'button',
          {
            class: 'btn',
            type: 'button',
            'data-f': 'wallet-pay-retry',
            disabled: busy,
            onclick: () => {
              if (!busy) retry(op.journal!.operation);
            },
          },
          t('wtab.receive.retry'),
        )
      : null,
  );
}
