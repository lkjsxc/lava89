import type { Author, ZapInvoice, ZapReceipt } from '../engine/protocol.ts';
import { h, replaceChildren } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { saveViewSlice } from '../shared/view-state.ts';
import { ability, failureText } from './can.ts';
import { plainName } from './parts.ts';
import type { ViewEnv } from './registry.ts';
import { extensionWaitKey, signerCancel } from './send-state.ts';
import { readZapContext } from './zap-context.ts';
import { retainedInvoice, zapTabState } from './zap-draft.ts';
import { createZapForm } from './zap-form.ts';
import {
  createInvoiceDisplay,
  matchesInvoice,
  payWithAvailableWallet,
  type WalletPhase,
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
  let outcome: WalletPhase = 'manual';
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
      hashes: invoices.slice(index).map((invoice) => invoice.paymentHash),
      pending: !settled && invoices.length > 0,
    }),
    acceptReceipts,
  );
  const name = (value: Author): void => env.setTitle(t('zap.title', { name: plainName(value) }));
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
  );
  const { form, head, split, primary } = entry;
  const payment = h('div', { class: 'zap-payment', hidden: true });
  const wallet = h('div', { class: 'zap-wallet muted', 'aria-label': t('wallet.title') });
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
  const offVisible = env.visible.subscribe((visible) => (visible ? resume() : pause()));
  const offAccount = engine.accounts.subscribe(() => {
    if (engine.me() !== account) {
      pause();
      account = engine.me();
      invoices = [];
      index = 0;
      settled = false;
      restored = false;
      invoiceLive = undefined;
      payment.replaceChildren();
      note.classList.remove('zapped');
      receipts.clear();
      if (env.visible.get()) resume();
    }
    if (ability(engine) !== 'ok' && signing) signing.abort();
    if (!invoices.length && !signing && !settled) entry.draw();
    drawWallet();
  });
  drawWallet();
  if (env.visible.get()) resume();
  return () => {
    closed = true;
    pause();
    offVisible();
    offAccount();
  };

  function drawWallet(): void {
    const current = engine.accounts
      .get()
      .accounts.find((row) => row.author.pubkey === account)?.wallet;
    wallet.textContent = current?.name ? `${t('wallet.group')} · ${current.name}` : '';
  }
  function resume(): void {
    if (target.k === 'event') context = readZapContext(env, target.id, preview, name);
    const saved =
      !invoices.length && !settled ? retainedInvoice(draft, target, account) : undefined;
    if (saved) {
      invoices = saved.invoices;
      index = saved.index;
      restored = true;
    }
    form.hidden = settled || invoices.length > 0; // absent-by-view: an issued invoice replaces the amount form
    payment.hidden = settled || invoices.length === 0; // absent-by-view: the tab has no invoice awaiting payment
    if (saved) void offerInvoice(false);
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
    if (signing !== controller) return;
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
    restored = false;
    invoices = previous
      ? invoices.map((invoice, at) => (at === index ? result.zapIntent!.invoices[0]! : invoice))
      : result.zapIntent.invoices;
    receipts.start();
    await offerInvoice();
  }

  function saveInvoice(): void {
    const invoice = invoices[index];
    draft.manual =
      !settled && outcome === 'manual' && invoice && invoice.expiresAt > Date.now()
        ? { account, invoices, index }
        : undefined;
    saveViewSlice(env.instance, 'zapDraft', draft);
  }

  async function offerInvoice(autopay = !restored): Promise<void> {
    clearInterval(clock);
    const invoice = invoices[index];
    if (!invoice || settled || !active()) return;
    outcome = autopay ? 'wallet' : 'manual';
    payment.hidden = false;
    const valid = () => active() && !settled && invoice === invoices[index];
    const display = createInvoiceDisplay(invoice, valid, () => void requestInvoice(true));
    invoiceLive = display;
    const stage = h(
      'div',
      { class: 'zap-step muted', hidden: invoices.length < 2 },
      t('zap.step', {
        part: index + 1,
        total: invoices.length,
      }),
    );
    payment.replaceChildren(stage, display.node);
    if (!autopay) display.manual();
    saveInvoice();
    updateInvoice();
    clock = setInterval(updateInvoice, 1000);
    if (!autopay) return;
    walletPayment?.abort();
    walletPayment = new AbortController();
    const controller = walletPayment;
    const paid = await payWithAvailableWallet(engine, account, invoice, valid, controller.signal);
    if (!valid() || walletPayment !== controller) return;
    walletPayment = undefined;
    outcome = paid;
    if (paid === 'manual') display.manual();
    saveInvoice();
    updateInvoice();
  }

  function updateInvoice(): void {
    if (invoiceLive?.update(note, outcome)) saveInvoice();
  }

  function acceptReceipts(evidence: readonly ZapReceipt[]): void {
    const start = index;
    while (
      invoices[index] &&
      evidence.some((row) => matchesInvoice(invoices[index]!, row, account))
    )
      index++;
    if (index === start) return;
    if (index === invoices.length) finish();
    else if (!signing) void offerInvoice();
  }

  function finish(): void {
    settled = true;
    clearInterval(clock);
    payment.hidden = true;
    saveInvoice();
    note.classList.add('zapped');
    note.textContent = t('zap.done', {
      amount: zapSats(invoices.reduce((sum, invoice) => sum + invoice.amountMsat, 0)),
    });
  }
}
