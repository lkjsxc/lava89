import type { Author, ZapInvoice, ZapTarget } from '../engine/protocol.ts';
import { h, replaceChildren } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { openPopover } from '../wm/menus.ts';
import { ability, failureText } from './can.ts';
import { toast } from './parts.ts';
import type { ViewEnv } from './registry.ts';
import { extensionWaitKey, signerCancel } from './send-state.ts';
import { createZapForm } from './zap-form.ts';
import { invoiceHandoff, matchesInvoice, payWithAvailableWallet } from './zap-invoice.ts';
import { zapReceiptRow, zapSats } from './zap-receipts.ts';

export function openZapSheet(
  env: ViewEnv,
  anchor: HTMLElement,
  target: ZapTarget,
  author: Author,
  address?: string,
): void {
  const { engine } = env;
  const zaps = engine.zaps;
  const account = engine.me();
  let receiptsRequest: { close(): void } | undefined;
  let receiptTimer: ReturnType<typeof setTimeout>;
  let clock: ReturnType<typeof setInterval>;
  let signTimer: ReturnType<typeof setTimeout>;
  let paidTimer: ReturnType<typeof setTimeout>;
  let signing: AbortController | undefined;
  let walletPayment: AbortController | undefined;
  let invoices: readonly ZapInvoice[] = [];
  let index = 0;
  let outcome: Awaited<ReturnType<typeof payWithAvailableWallet>> | 'wallet' = 'manual';
  let closed = false;
  let settled = false;
  let expired = false;
  let lastReceipts = '';
  let invoiceLive: HTMLElement;
  const note = h('div', { class: 'zap-line muted', role: 'status' });
  const foot = h('ul', { class: 'zap-receipts', 'aria-label': t('zap.receipts'), hidden: true });
  const entry = createZapForm(env, target, author, address, note, () => void requestInvoice());
  const { form, head, split, primary } = entry;
  const payment = h('div', { class: 'zap-payment', hidden: true });
  const el = h(
    'section',
    {
      class:
        (anchor.closest('[data-pane]')?.getBoundingClientRect().width ?? innerWidth) < 600
          ? 'zap-sheet bottom'
          : 'zap-sheet',
      role: 'dialog',
      'aria-label': t('act.zap'),
      tabindex: -1,
    },
    h(
      'div',
      { class: 'zap-top' },
      head,
      h(
        'button',
        {
          class: 'zap-dismiss',
          type: 'button',
          'aria-label': t('zap.close'),
          onclick: () => close(),
        },
        '×',
      ),
    ),
    split,
    form,
    payment,
    note,
    foot,
  );
  const close = openPopover(env.layer, anchor, el, { panel: true, sheet: true, closed: dispose });
  const offVisible = env.visible?.subscribe((visible) => {
    if (!visible) close();
  });
  const offAccount = engine.accounts.subscribe(() => {
    if (account !== engine.me() || ((signing || invoices.length) && ability(engine) !== 'ok'))
      close();
    else if (!invoices.length && !signing) entry.draw();
  });
  el.focus({ preventScroll: true });
  entry.start();
  readReceipts();

  function dispose(): void {
    closed = true;
    clearTimeout(receiptTimer);
    clearTimeout(paidTimer);
    clearTimeout(signTimer);
    clearInterval(clock);
    entry.dispose();
    receiptsRequest?.close();
    signing?.abort();
    walletPayment?.abort();
    offVisible?.();
    offAccount();
  }

  async function requestInvoice(renew = false): Promise<void> {
    if (closed || signing || ability(engine) !== 'ok' || (!renew && primary.disabled)) return;
    const previous = renew ? invoices[index] : undefined;
    const previousIndex = index;
    const controller = new AbortController();
    signing = controller;
    clearInterval(clock);
    form.hidden = true;
    payment.hidden = true;
    const cancel = signerCancel('compose.cancel', () => controller.abort());
    const progress = (text: string): void => replaceChildren(note, text, ' ', cancel);
    progress(t('write.signing'));
    cancel.focus({ preventScroll: true });
    if (
      engine.accounts.get().accounts.find((row) => row.author.pubkey === account)?.signer ===
      'remote'
    )
      signTimer = setTimeout(() => progress(t('account.busy.remote')), 10_000);
    const result = await engine.act(
      {
        a: 'zap.invoice',
        as: account,
        intent: {
          target,
          amountMsat: entry.amount() * 1000,
          comment: entry.comment(),
          ...(previous ? { recipient: previous.recipient } : {}),
        },
      },
      {
        zapSignal: controller.signal,
        signerWait: (stage) =>
          progress(
            t(
              stage === 'approval'
                ? 'zap.approve'
                : stage
                  ? extensionWaitKey(stage)
                  : 'write.signing',
            ),
          ),
      },
    );
    clearTimeout(signTimer);
    signing = undefined;
    if (closed || settled) return;
    if (previous && previousIndex !== index) return void offerInvoice();
    if (controller.signal.aborted || !result.ok || !result.zapIntent?.invoices.length) {
      if (renew) {
        payment.hidden = false;
        note.textContent = controller.signal.aborted
          ? t('signer.cancelled')
          : failureText(result.error);
      } else {
        form.hidden = false;
        entry.draw();
        note.textContent = controller.signal.aborted
          ? t('signer.cancelled')
          : failureText(result.error);
      }
      return;
    }
    entry.remember();
    invoices = previous
      ? invoices.map((invoice, at) => (at === index ? result.zapIntent!.invoices[0]! : invoice))
      : result.zapIntent.invoices;
    restartReceipts();
    await offerInvoice();
  }

  async function offerInvoice(): Promise<void> {
    clearInterval(clock);
    const invoice = invoices[index];
    if (!invoice) return;
    expired = false;
    outcome = 'wallet';
    invoiceLive = h('div');
    payment.hidden = false;
    const valid = () => !closed && !settled && invoice === invoices[index];
    const stage = h(
      'div',
      { class: 'zap-step muted', hidden: invoices.length < 2 },
      t('zap.step', {
        part: index + 1,
        total: invoices.length,
      }),
    );
    payment.replaceChildren(stage, invoiceLive);
    updateInvoice();
    clock = setInterval(updateInvoice, 1000);
    walletPayment?.abort();
    walletPayment = new AbortController();
    const paid = await payWithAvailableWallet(
      engine,
      account,
      invoice,
      valid,
      walletPayment.signal,
    );
    if (!valid()) return;
    outcome = paid;
    if (paid === 'manual' && Date.now() < invoice.expiresAt)
      invoiceLive.replaceChildren(invoiceHandoff(invoice, valid));
    updateInvoice();
  }

  function updateInvoice(): void {
    const invoice = invoices[index];
    const remaining = (invoice?.expiresAt ?? 0) - Date.now();
    const amount = zapSats(invoice?.amountMsat ?? entry.amount() * 1000);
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
                : t('zap.waiting', { amount, minutes: Math.ceil(remaining / 60_000) });
    if (note.textContent !== text) note.textContent = text;
    if (remaining > 0 || expired || outcome !== 'manual') return;
    expired = true;
    invoiceLive.replaceChildren(
      h(
        'button',
        { type: 'button', class: 'btn', onclick: () => void requestInvoice(true) },
        t('zap.newInvoice'),
      ),
    );
  }

  function restartReceipts(): void {
    clearTimeout(receiptTimer);
    receiptsRequest?.close();
    readReceipts();
  }
  function readReceipts(): void {
    const hashes = invoices.slice(index).map((invoice) => invoice.paymentHash);
    receiptsRequest = zaps?.receipts(
      { target, limit: 32, ...(hashes.length ? { paymentHashes: hashes } : {}) },
      (view) => {
        if (view.page) {
          const { rows, matching } = view.page;
          const signature = JSON.stringify(rows);
          if (lastReceipts !== signature) {
            lastReceipts = signature;
            foot.replaceChildren(...rows.map((row) => zapReceiptRow(row, env)));
            foot.hidden = rows.length === 0;
          }
          const evidence = matching ?? rows;
          const start = index;
          while (
            invoices[index] &&
            evidence.some((row) => matchesInvoice(invoices[index]!, row, account))
          )
            index++;
          if (index !== start) {
            if (index === invoices.length) finish();
            else if (!signing) void offerInvoice();
          }
        }
        if (view.phase !== 'loading' && !settled)
          receiptTimer = setTimeout(readReceipts, invoices.length ? 2000 : 8000);
      },
    );
  }

  function finish(): void {
    settled = true;
    clearInterval(clock);
    clearTimeout(receiptTimer);
    receiptsRequest?.close();
    payment.hidden = true;
    note.classList.add('zapped');
    const text = t('zap.done', { amount: zapSats(entry.amount() * 1000) });
    note.textContent = text;
    paidTimer = setTimeout(() => {
      close();
      toast(env.layer, text);
    }, 1500);
  }
}
