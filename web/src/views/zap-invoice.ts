import QRCode from 'qrcode';
import type { Engine } from '../engine/client.ts';
import { recordActivity } from '../engine/my-activity-local.ts';
import type { Failure, ZapInvoice, ZapReceipt } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { offerSound } from '../shared/sounds.ts';
import { failureText } from './can.ts';
import { extensionWaitKey } from './send-state.ts';
import { zapSats } from './zap-receipts.ts';

type BrowserWallet = { enable(): Promise<void>; sendPayment(invoice: string): Promise<unknown> };
export type WalletOutcome = 'manual' | 'paid' | 'refused' | 'uncertain' | 'closed';
export type WalletPhase = WalletOutcome | 'wallet';

export function createInvoiceDisplay(
  invoice: ZapInvoice,
  valid: () => boolean,
  renew: () => void,
  pay?: () => void,
) {
  const node = h('div');
  let expired = false;
  return {
    node,
    manual() {
      if (Date.now() < invoice.expiresAt) node.replaceChildren(invoiceHandoff(invoice, valid, pay));
    },
    update(line: HTMLElement, outcome: WalletPhase, unsent = false): boolean {
      const remaining = invoice.expiresAt - Date.now();
      const amount = zapSats(invoice.amountMsat);
      const text =
        outcome === 'paid'
          ? t('zap.paidWaiting', { amount })
          : outcome === 'refused'
            ? t('error.wallet-refused')
            : outcome === 'uncertain'
              ? t('zap.walletUncertain')
              : outcome === 'wallet'
                ? t('zap.walletWaiting')
                : remaining <= 0
                  ? t('zap.expired')
                  : unsent
                    ? t('zap.walletUnsent')
                    : t('zap.waiting', { amount, minutes: Math.ceil(remaining / 60_000) });
      if (line.textContent !== text) line.textContent = text;
      if (remaining > 0 || expired || outcome !== 'manual') return false;
      expired = true;
      node.replaceChildren(
        h('button', { type: 'button', class: 'btn', onclick: renew }, t('zap.newInvoice')),
      );
      return true;
    },
  };
}

/** Once a wallet receives the invoice, an ambiguous answer must never trigger a second payment. */
export async function payWithBrowserWallet(
  invoice: ZapInvoice,
  valid: () => boolean,
): Promise<WalletOutcome> {
  const wallet = (window as Window & { webln?: BrowserWallet }).webln;
  if (!wallet || invoice.invoice.startsWith('mock-zap-invoice:')) return 'manual';
  try {
    await wallet.enable();
  } catch {
    return 'manual';
  }
  if (!valid()) return 'closed';
  if (Date.now() >= invoice.expiresAt) return 'manual';
  try {
    const result = await wallet.sendPayment(invoice.invoice);
    if (result) offerSound('tink');
    return result ? 'paid' : 'uncertain';
  } catch {
    return 'uncertain';
  }
}

export async function payWithAvailableWallet(
  engine: Engine,
  account: string,
  invoice: ZapInvoice,
  valid: () => boolean,
  signal: AbortSignal,
): Promise<WalletOutcome> {
  const wallet = engine.accounts
    .get()
    .accounts.find((row) => row.author.pubkey === account)?.wallet;
  const record = (): void =>
    recordActivity(account, {
      verb: 'zap',
      at: Date.now(),
      ...(invoice.target.k === 'event'
        ? { target: invoice.target.id }
        : { pubkey: invoice.target.pubkey }),
    });
  if (!wallet) {
    const outcome = await payWithBrowserWallet(invoice, valid);
    if (outcome === 'paid') record();
    return outcome;
  }
  if (Date.now() >= invoice.expiresAt) return 'manual';
  if (!valid() || !invoice.requestId) return 'closed';
  const result = await engine.act(
    {
      a: 'wallet.pay',
      as: account,
      requestId: invoice.requestId,
      paymentHash: invoice.paymentHash,
    },
    { zapSignal: signal },
  );
  if (result.ok) record();
  if (!valid()) return 'closed';
  if (result.ok) {
    offerSound('tink');
    return 'paid';
  }
  if (result.error?.code === 'wallet-refused') return 'refused';
  // A failure before a wallet command was transmitted allows another way to pay.
  return result.error?.code === 'wallet-unavailable' ? 'manual' : 'uncertain';
}

export function matchesInvoice(invoice: ZapInvoice, receipt: ZapReceipt, account: string): boolean {
  return (
    !!invoice.requestId &&
    receipt.requestId === invoice.requestId &&
    receipt.paymentHash === invoice.paymentHash &&
    receipt.recipient === invoice.recipient &&
    receipt.provider === invoice.provider &&
    receipt.amountMsat === String(invoice.amountMsat) &&
    receipt.sender.k === 'public' &&
    receipt.sender.pubkey === account
  );
}

/** The first share without a receipt. One for an invoice since renewed for the same person counts too. */
export function firstUnpaid(
  invoices: readonly ZapInvoice[],
  index: number,
  replaced: readonly ZapInvoice[],
  evidence: readonly ZapReceipt[],
  account: string,
): number {
  const paid = (share: ZapInvoice): boolean =>
    [share, ...replaced.filter((old) => old.recipient === share.recipient)].some((invoice) =>
      evidence.some((row) => matchesInvoice(invoice, row, account)),
    );
  let next = index;
  while (next < invoices.length && paid(invoices[next]!)) next++;
  return next;
}

export const issuedMsat = (invoices: readonly ZapInvoice[]): number =>
  invoices.reduce((sum, invoice) => sum + invoice.amountMsat, 0);

export function invoiceHandoff(
  invoice: Pick<ZapInvoice, 'invoice' | 'expiresAt'>,
  valid: () => boolean,
  pay?: () => void,
  alwaysShowQr = false,
): HTMLElement {
  const qr = h('canvas', {
    class: 'zap-qr',
    role: 'img',
    'aria-label': t('zap.qr'),
  });
  const box = h('div', { class: alwaysShowQr ? 'zap-code revealed' : 'zap-code' }, qr);
  const message = h('span', { class: 'muted', role: 'status' });
  const usable = () => valid() && Date.now() < invoice.expiresAt;
  const open = h(
    'a',
    {
      class: 'btn primary zap-open-wallet',
      href: `lightning:${invoice.invoice}`,
      onclick: (e) => {
        if (!usable()) e.preventDefault();
      },
    },
    t('zap.openWallet'),
  );
  const show = h(
    'button',
    {
      class: 'btn zap-show-qr',
      hidden: alwaysShowQr,
      type: 'button',
      'aria-expanded': false,
      onclick: () => {
        const visible = box.classList.toggle('revealed');
        show.setAttribute('aria-expanded', String(visible));
        show.textContent = t(visible ? 'account.pair.hideQr' : 'account.pair.showQr');
      },
    },
    t('account.pair.showQr'),
  );
  const copy = h(
    'button',
    {
      class: 'btn',
      type: 'button',
      onclick: async () => {
        if (!usable()) return;
        try {
          await navigator.clipboard.writeText(invoice.invoice);
          if (valid()) message.textContent = t('zap.copied');
        } catch {
          if (valid()) message.textContent = t('zap.copyFailed');
        }
      },
    },
    t('zap.copyInvoice'),
  );
  const value = invoice.invoice;
  void QRCode.toCanvas(qr, value, { errorCorrectionLevel: 'M', width: 480 }).then(
    () => {
      qr.style.removeProperty('width');
      qr.style.removeProperty('height');
    },
    () => {
      qr.hidden = true;
      box.classList.add('failed');
      show.hidden = true;
      if (valid()) message.textContent = t('zap.qrFailed');
    },
  );
  return h(
    'div',
    { class: alwaysShowQr ? 'zap-handoff winvoice' : 'zap-handoff' },
    box,
    h(
      'div',
      { class: 'zap-wallet-actions' },
      open,
      show,
      copy,
      pay ? h('button', { class: 'btn', type: 'button', onclick: pay }, t('zap.payWallet')) : null,
    ),
    message,
  );
}

export const invoiceStep = (index: number, total: number): HTMLElement =>
  h(
    'div',
    { class: 'zap-step muted', hidden: total < 2 },
    t('zap.step', { part: index + 1, total }),
  );

export const zapFailureText = (error: Failure | undefined): string =>
  failureText(error?.message === error?.code && error ? { code: error.code } : error);

export function drawZapWallet(node: HTMLElement, engine: Engine, account: string): void {
  const current = engine.accounts
    .get()
    .accounts.find((row) => row.author.pubkey === account)?.wallet;
  node.textContent = current?.name ? `${t('wallet.group')} · ${current.name}` : '';
}

export function zapSignerProgress(stage?: Parameters<typeof extensionWaitKey>[0]): string {
  return t(
    stage === 'approval' ? 'zap.approve' : stage ? extensionWaitKey(stage) : 'write.signing',
  );
}
