import type {
  WalletOperation,
  WalletState,
  WalletWithdrawAddress,
  WalletWithdrawQuote,
} from '../engine/wallet-types.ts';
import { h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import { mintName } from './wallet-parts.ts';
import { canPay, failedLine, satAmount, statusLine } from './wallet-pay-parts.ts';
import { addressError, addressFields, addressInput, inRange } from './wallet-withdraw-address.ts';

const errors: Partial<Record<NonNullable<WalletOperation['error']>, Key>> = {
  'invalid-invoice': 'wtab.withdraw.invalid',
  'invoice-expired': 'wtab.withdraw.invoiceExpired',
  'invoice-no-amount': 'wtab.withdraw.noAmount',
  'invoice-network': 'wtab.withdraw.network',
  'insufficient-funds': 'wtab.withdraw.over',
  'quote-expired': 'wtab.withdraw.expired',
  'payment-failed': 'wtab.withdraw.failed',
};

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

type Context = {
  value: string;
  request: string | undefined;
  provider: WalletWithdrawAddress | undefined;
  amount: string;
  comment: string;
  quote: WalletWithdrawQuote | undefined;
  result: WalletOperation | undefined;
  authorized: boolean;
  recovery: boolean;
  clipboard: boolean;
  change(next: string): void;
  changeField(field: 'amount' | 'comment', next: string): void;
  getInvoice(): void;
  requote(): void;
  retry(operation: string): void;
  paste(): Promise<void>;
  submit(quote: WalletWithdrawQuote): void;
};
export function renderWithdraw(s: WalletState, c: Context): HTMLElement {
  const {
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
    paste,
    submit,
  } = c;
  const pending = result?.journal;
  const paying = authorized && !!request && !recovery;
  const expired = !!quote && (Date.now() >= quote.expiresAt || result?.error === 'quote-expired');
  const over =
    !!quote &&
    (!quote.affordable ||
      (s.mints.find((m) => m.url === quote?.mint && m.unit === 'sat')?.available ?? 0) <
        quote.amount + quote.networkFee + quote.mintFee);
  const isAddress = addressInput(value);
  const domain = result?.addressDomain ?? provider?.domain ?? value.trim().split('@').at(-1) ?? '';
  const error = result?.error;
  const addrError = addressError(error, domain, provider, amount);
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
              onclick: paste,
            },
            t('wtab.withdraw.paste'),
          )
        : null,
    ),
    invoice,
    statusLine(t('wtab.withdraw.help')),
    ...(isAddress
      ? addressFields(value, provider, amount, comment, disabled || !!request, changeField)
      : []),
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
                : addrError
                  ? addrError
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
    isAddress && !quote && !pending && error !== 'payment-failed' && error !== 'quote-expired'
      ? h(
          'button',
          {
            class: 'btn primary',
            type: 'button',
            'data-f': 'wallet-withdraw-get-invoice',
            disabled:
              !provider ||
              !inRange(provider, amount) ||
              comment.length > provider.commentAllowed ||
              !!request ||
              !canPay(s),
            onclick: getInvoice,
          },
          t('wtab.address.get'),
        )
      : null,
    (!isAddress || !!quote) &&
      !pending &&
      !expired &&
      error !== 'quote-expired' &&
      error !== 'payment-failed'
      ? h(
          'button',
          {
            class: 'btn primary',
            type: 'button',
            disabled: !canSubmit,
            'data-f': 'wallet-withdraw-submit',
            onclick: () => {
              if (canSubmit && quote) submit(quote);
            },
          },
          quote
            ? t('wtab.withdraw.action', { amount: satAmount(quote.amount) })
            : t('wtab.act.withdraw'),
        )
      : null,
  );
}
