import type { Author, ZapInvoice, ZapTarget } from '../engine/protocol.ts';
import { loadViewState } from '../shared/view-state.ts';
import { zapTargetKey } from './zap-route.ts';

export type ZapDraft = {
  amount?: number | null;
  comment?: string;
  manual?: {
    account: string;
    invoices: readonly ZapInvoice[];
    index: number;
    comment?: string;
    /** Renewed away, newest first: one may still settle late. */
    replaced?: readonly ZapInvoice[];
  };
};
export type ZapTabState = {
  target: ZapTarget;
  author: Author;
  address?: string;
  zapDraft?: ZapDraft;
};

export function zapTabState(instance: string): ZapTabState | undefined {
  const { target, author, address, zapDraft } = loadViewState<ZapTabState>(instance);
  if (!target || !author) return;
  const id = target.k === 'event' ? target.id : target.k === 'profile' ? target.pubkey : '';
  if (
    !/^[0-9a-f]{64}$/.test(id) ||
    typeof author.pubkey !== 'string' ||
    typeof author.name !== 'string'
  )
    return;
  const amount = zapDraft?.amount;
  return {
    target,
    author,
    address,
    zapDraft: {
      amount:
        amount === null ||
        (typeof amount === 'number' &&
          Number.isSafeInteger(amount) &&
          Number.isSafeInteger(amount * 1000) &&
          amount > 0)
          ? amount
          : undefined,
      comment: typeof zapDraft?.comment === 'string' ? zapDraft.comment.slice(0, 4096) : undefined,
      manual: zapDraft?.manual,
    },
  };
}

export function retainedInvoice(draft: ZapDraft, target: ZapTarget, account: string) {
  const payment = draft.manual;
  if (payment?.account !== account || !account || !Array.isArray(payment.invoices)) return;
  const invoice = payment.invoices[payment.index];
  const usable = (row: ZapInvoice | undefined): boolean =>
    row?.state === 'unpaid' &&
    !!row.target &&
    zapTargetKey(row.target) === zapTargetKey(target) &&
    typeof row.invoice === 'string' &&
    row.invoice.length > 0;
  if (!invoice || !(invoice.expiresAt > Date.now()) || !payment.invoices.every(usable)) return;
  const replaced = Array.isArray(payment.replaced) ? payment.replaced.filter(usable) : [];
  return { ...payment, replaced };
}
