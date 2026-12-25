import type { Author, ZapInvoice, ZapReceipt } from '../engine/protocol.ts';
import { h, replaceChildren } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { saveViewSlice } from '../shared/view-state.ts';
import { ability } from './can.ts';
import { plainName } from './parts.ts';
import type { ViewEnv } from './registry.ts';
import { signerCancel } from './send-state.ts';
import { readZapContext } from './zap-context.ts';
import { retainedInvoice, zapTabState } from './zap-draft.ts';
import { createZapForm } from './zap-form.ts';
import {
  createInvoiceDisplay,
  drawZapWallet,
  firstUnpaid,
  invoiceStep,
  issuedMsat,
  payWithAvailableWallet,
  type WalletPhase,
  zapFailureText,
  zapSignerProgress,
} from './zap-invoice.ts';
import { createZapReceiptList, zapSats } from './zap-receipts.ts';
export function mountZapTab(el: HTMLElement, env: ViewEnv): () => void {
  const state = zapTabState(env.instance);
  if (!state) {
    el.append(h('div', { class: 'muted' }, t('quote.missing')));
    return () => undefined;
  }
  const { target, author, address } = state;
  const draft = state.zapDraft ?? {};
  const { engine } = env;
  let account = engine.me();
  let context: { close(): void } | undefined;
  let clock: ReturnType<typeof setInterval>;
  let signTimer: ReturnType<typeof setTimeout>;
  let signing: AbortController | undefined;
  let walletPayment: AbortController | undefined;
  let invoices: readonly ZapInvoice[] = [];
  let index = 0;
  let replaced: readonly ZapInvoice[] = []; // Renewed away, but one may still settle late.
  let comment = '';
  let outcome: WalletPhase = 'manual';
  let unsent = false; // The last try never reached the wallet, so it may be tried again.
  let closed = false;
  const active = () => !closed && env.visible.get();
  let settled = false;
  let restored = false;
  let invoiceLive: ReturnType<typeof createInvoiceDisplay> | undefined;
  const note = h('div', { class: 'zap-line muted', role: 'status' });
  const receipts = createZapReceiptList(
    env,
    target,
    () => ({
      // The engine takes 32: what is still owed first, then the newest replaced.
      hashes: [...invoices.slice(index), ...replaced].map((row) => row.paymentHash).slice(0, 32),
      pending: !settled && invoices.length > 0,
    }),
    acceptReceipts,
  );
  const name = (value: Author): void => env.setTitle(t('zap.title', { name: plainName(value) }));
  const wallet = h('div', { class: 'zap-wallet muted', 'aria-label': t('wallet.title') });
  const entry = createZapForm(
    env,
    target,
    author,
    address,
    note,
    () => void requestInvoice(),
    draft,
    (amount, comment) => {
      draft.amount = amount;
      draft.comment = comment;
      saveViewSlice(env.instance, 'zapDraft', draft);
    },
    name,
    (mode) => {
      wallet.hidden = mode;
    },
    (amount, id, comment) => {
      receipts.local(id, amount, comment);
      finish(amount);
    },
  );
  const { form, head, split, primary } = entry;
  const payment = h('div', { class: 'zap-payment', hidden: true });
  const preview = h('div', { class: 'zap-target' });
  el.append(
    h(
      'section',
      { class: 'zap-tab' },
      target.k === 'event' ? preview : null,
      head,
      split,
      form,
      wallet,
      payment,
      note,
      receipts.node,
    ),
  );
  name(author);
  drawZapWallet(wallet, engine, account);
  const offVisible = env.visible.subscribe((visible) => (visible ? resume() : pause()));
  const offAccount = engine.accounts.subscribe(() => {
    if (engine.me() !== account) {
      pause();
      entry.reset();
      account = engine.me();
      invoices = replaced = [];
      index = 0;
      settled = false;
      restored = false;
      invoiceLive = undefined;
      payment.replaceChildren();
      note.classList.remove('zapped');
      receipts.clear();
      if (env.visible.get()) resume();
    }
    if (ability(engine) !== 'ok') {
      signing?.abort();
      entry.reset();
    } else if (active() && !invoices.length && !signing && !settled) entry.followWallet();
    if (!invoices.length && !signing && !settled) entry.draw();
    drawZapWallet(wallet, engine, account);
  });
  if (env.visible.get()) resume();
  return () => {
    closed = true;
    pause();
    offVisible();
    offAccount();
  };
  function resume(): void {
    if (target.k === 'event') context = readZapContext(env, target.id, preview, name);
    const saved =
      !invoices.length && !settled ? retainedInvoice(draft, target, account) : undefined;
    if (saved) {
      ({ invoices, index, replaced } = saved);
      comment = saved.comment ?? entry.comment();
      restored = true;
    }
    form.hidden = settled || invoices.length > 0; // absent-by-view: issued invoice
    payment.hidden = settled || invoices.length === 0; // absent-by-view: no invoice
    if (saved) offerInvoice();
    else if (!payment.hidden) {
      updateInvoice();
      clock = setInterval(updateInvoice, 1000);
    } else if (!settled) entry.start();
    receipts.start();
  }
  function pause(): void {
    context?.close();
    context = undefined;
    preview.replaceChildren();
    clearTimeout(signTimer);
    clearInterval(clock);
    entry.pause();
    receipts.pause();
    signing?.abort();
    signing = undefined;
    walletPayment?.abort();
    walletPayment = undefined;
    if (outcome === 'wallet') outcome = 'uncertain';
  }
  async function requestInvoice(renew = false): Promise<void> {
    if (!active() || signing || ability(engine) !== 'ok' || (!renew && primary.disabled)) return;
    entry.pause();
    const previous = renew ? invoices[index] : undefined;
    const controller = new AbortController();
    signing = controller;
    clearInterval(clock);
    form.hidden = true;
    payment.hidden = true;
    const cancel = signerCancel('compose.cancel', () => controller.abort());
    const progress = (text: string): void => replaceChildren(note, text, ' ', cancel);
    if (!renew) comment = entry.comment();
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
          amountMsat: renew ? issuedMsat(invoices) : entry.amount() * 1000,
          comment,
          ...(previous ? { recipient: previous.recipient } : {}),
        },
      },
      {
        zapSignal: controller.signal,
        signerWait: (stage) => progress(zapSignerProgress(stage)),
      },
    );
    if (signing !== controller) return;
    clearTimeout(signTimer);
    signing = undefined;
    if (closed || settled) return;
    if (previous && previous !== invoices[index]) return void offerInvoice();
    if (controller.signal.aborted || !result.ok || !result.zapIntent?.invoices.length) {
      if (renew) {
        payment.hidden = false;
        note.textContent = controller.signal.aborted
          ? t('signer.cancelled')
          : zapFailureText(result.error);
      } else {
        form.hidden = false;
        entry.followWallet();
        entry.fail(
          controller.signal.aborted ? t('signer.cancelled') : zapFailureText(result.error),
        );
      }
      return;
    }
    entry.remember();
    restored = false;
    replaced = previous ? [previous, ...replaced].slice(0, 32) : [];
    invoices = previous
      ? invoices.map((invoice, at) => (at === index ? result.zapIntent!.invoices[0]! : invoice))
      : result.zapIntent.invoices;
    receipts.start();
    offerInvoice();
  }
  function saveInvoice(): void {
    const invoice = invoices[index];
    draft.manual =
      !settled && outcome === 'manual' && invoice && invoice.expiresAt > Date.now()
        ? { account, invoices, index, comment, replaced }
        : undefined;
    saveViewSlice(env.instance, 'zapDraft', draft);
  }
  function offerInvoice(): void {
    clearInterval(clock);
    const selected = invoices[index];
    if (!selected || settled || !active()) return;
    const invoice = selected;
    outcome = 'manual';
    unsent = false;
    payment.hidden = false;
    const valid = () => active() && !settled && invoice === invoices[index];
    const canPay = !restored && (wallet.textContent || 'webln' in window);
    const display = createInvoiceDisplay(
      invoice,
      valid,
      () => void requestInvoice(true),
      canPay ? pay : undefined,
    );
    invoiceLive = display;
    payment.replaceChildren(invoiceStep(index, invoices.length), display.node);
    display.manual();
    saveInvoice();
    updateInvoice();
    clock = setInterval(updateInvoice, 1000);
    async function pay(): Promise<void> {
      if (!valid() || outcome !== 'manual' || Date.now() >= invoice.expiresAt) return;
      outcome = 'wallet';
      display.node.replaceChildren();
      saveInvoice();
      updateInvoice();
      const controller = (walletPayment = new AbortController());
      const paid = await payWithAvailableWallet(engine, account, invoice, valid, controller.signal);
      if (!valid() || walletPayment !== controller) return;
      walletPayment = undefined;
      outcome = paid;
      unsent = paid === 'manual';
      if (paid === 'manual') display.manual();
      saveInvoice();
      updateInvoice();
    }
  }
  function updateInvoice(): void {
    if (invoiceLive?.update(note, outcome, unsent)) saveInvoice();
  }
  function acceptReceipts(evidence: readonly ZapReceipt[]): void {
    const start = index;
    index = firstUnpaid(invoices, index, replaced, evidence, account);
    if (index === start) return;
    if (index === invoices.length) finish();
    else if (!signing) offerInvoice();
  }
  function finish(ecash?: number): void {
    settled = true;
    clearInterval(clock);
    payment.hidden = true;
    saveInvoice();
    note.classList.add('zapped');
    form.hidden = true;
    if (ecash !== undefined) entry.finishEcash(ecash);
    const amount = zapSats(ecash === undefined ? issuedMsat(invoices) : ecash * 1000);
    note.textContent = t(ecash === undefined ? 'zap.done' : 'zap.ecash.done', { amount });
  }
}
