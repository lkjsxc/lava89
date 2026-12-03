import type { WalletError, WalletWithdrawAddress } from '../engine/wallet-types.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { satAmount, statusLine, validAmount } from './wallet-pay-parts.ts';

// Classification only: the Worker validates and decodes all addresses and invoices.
export const addressInput = (raw: string): boolean =>
  /^\s*(?:lightning:)?lnurl1/i.test(raw) || raw.includes('@');
const bounds = (a: WalletWithdrawAddress) => ({
  min: Math.ceil(a.minMsat / 1000),
  max: Math.floor(a.maxMsat / 1000),
});
export function inRange(a: WalletWithdrawAddress, raw: string): boolean {
  const { min, max } = bounds(a);
  return validAmount(raw) && Number(raw) >= min && Number(raw) <= max;
}
const range = (a: WalletWithdrawAddress) => {
  const { min, max } = bounds(a);
  return { min: satAmount(min), max: satAmount(max) };
};
export function addressError(
  error: WalletError | undefined,
  domain: string,
  a: WalletWithdrawAddress | undefined,
  amount: string,
): HTMLElement | null {
  if (error === 'address-mismatch') return statusLine(t('wtab.address.mismatch'), true);
  if (error === 'address-not-found')
    return statusLine(t('wtab.address.notFound', { domain }), true);
  if (error === 'address-unanswered')
    return statusLine(t('wtab.address.unanswered', { domain }), true);
  if (a && (error === 'address-range' || (amount !== '' && !inRange(a, amount))))
    return statusLine(t('wtab.address.outOfRange', range(a)), true);
  return null;
}
export function addressFields(
  raw: string,
  a: WalletWithdrawAddress | undefined,
  amount: string,
  comment: string,
  disabled: boolean,
  change: (field: 'amount' | 'comment', value: string) => void,
): (HTMLElement | null)[] {
  const { min, max } = a ? bounds(a) : { min: 1, max: 2 ** 40 };
  const single = (s: string) =>
    h('p', { class: 'wline muted waddr-line', title: s, dir: 'auto' }, s);
  return [
    single(t('wtab.address.to', { address: raw.trim().replace(/^lightning:/i, '') })),
    a ? single(a.description) : null,
    a
      ? h(
          'label',
          { class: 'wfield' },
          t('wtab.pay.amount'),
          h(
            'span',
            { class: 'wform' },
            h('input', {
              type: 'number',
              min,
              max,
              step: 1,
              inputmode: 'numeric',
              'data-f': 'wallet-withdraw-amount',
              'aria-label': t('wtab.pay.amount'),
              value: amount,
              disabled,
              oninput: (e) => change('amount', (e.currentTarget as HTMLInputElement).value),
            }),
            'sat',
          ),
        )
      : null,
    a ? statusLine(t('wtab.address.range', range(a))) : null,
    a?.commentAllowed
      ? h(
          'label',
          { class: 'wfield' },
          t('wtab.address.comment'),
          h('input', {
            type: 'text',
            'data-f': 'wallet-withdraw-comment',
            'aria-label': t('wtab.address.comment'),
            maxlength: a.commentAllowed,
            value: comment,
            disabled,
            oninput: (e) => change('comment', (e.currentTarget as HTMLInputElement).value),
          }),
        )
      : null,
  ];
}
