import type { Author, ZapReceipt, ZapTarget } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { getLang, t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { knownPerson, learnPerson } from '../shared/people.ts';
import { displayName, faceButton, nameButton } from './parts.ts';
import type { ViewEnv } from './registry.ts';

export function zapAuthor(pubkey: string, author?: Author): Author {
  return author ? learnPerson(author) : (knownPerson(pubkey) ?? { pubkey, name: '', npub: pubkey });
}

export const zapSats = (amountMsat: string | number): string =>
  new Intl.NumberFormat(getLang(), { maximumFractionDigits: 3 }).format(Number(amountMsat) / 1000);

export function createZapReceiptList(
  env: ViewEnv,
  target: ZapTarget,
  expected: () => { hashes: string[]; pending: boolean },
  accept: (rows: readonly ZapReceipt[]) => void,
) {
  const node = h('ul', { class: 'zap-receipts', 'aria-label': t('zap.receipts'), hidden: true });
  const total = h('div', { class: 'zap-line muted' });
  const root = h('div', { hidden: true }, total, node);
  let rows: readonly ZapReceipt[] = [];
  let amountMsat = '0';
  let local: DisplayReceipt | undefined;
  let localExpiry = 0;
  let request: { close(): void } | undefined;
  let timer: ReturnType<typeof setTimeout>;
  let signature = '';
  let generation = 0;
  function draw(): void {
    if (local && (rows.some((row) => row.id === local?.id) || Date.now() >= localExpiry))
      local = undefined;
    const ordered = [...rows, ...(local ? [local] : [])].sort(
      (a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id),
    );
    const next = JSON.stringify([ordered, amountMsat, local?.id]);
    if (next === signature) return;
    signature = next;
    node.replaceChildren(...ordered.map((row) => zapReceiptRow(row, env)));
    node.hidden = ordered.length === 0;
    root.hidden = node.hidden;
    total.hidden = target.k !== 'event';
    total.textContent = `${t('zap.receipts')} · ${t('zap.sats', {
      amount: zapSats(Number(amountMsat) + Number(local?.amountMsat ?? 0)),
    })}`;
  }
  function pause(): void {
    generation++;
    clearTimeout(timer);
    request?.close();
    request = undefined;
  }
  function start(): void {
    pause();
    if (!env.visible.get()) return;
    const token = generation;
    const { hashes } = expected();
    request = env.engine.zaps?.receipts(
      { target, limit: 32, ...(hashes.length ? { paymentHashes: hashes } : {}) },
      (view) => {
        if (token !== generation) return;
        if (view.page) {
          rows = view.page.rows;
          amountMsat = view.page.total.amountMsat;
          draw();
          accept(view.page.matching ?? rows);
        }
        clearTimeout(timer);
        if (view.phase !== 'loading') timer = setTimeout(start, expected().pending ? 2000 : 8000);
      },
    );
  }
  return {
    node: root,
    local(id: string, amount: number, comment: string) {
      local = {
        id,
        amountMsat: String(amount * 1000),
        createdAt: Date.now(),
        sender: { k: 'public', pubkey: env.engine.me() },
        verification: 'ecash',
        comment,
      };
      localExpiry = Date.now() + 30_000;
      draw();
      start();
    },
    start,
    pause,
    clear() {
      signature = '';
      rows = [];
      local = undefined;
      amountMsat = '0';
      draw();
    },
  };
}

type DisplayReceipt = Pick<
  ZapReceipt,
  'id' | 'createdAt' | 'sender' | 'amountMsat' | 'verification' | 'comment' | 'author'
>;

export function zapReceiptRow(row: DisplayReceipt, env: ViewEnv): HTMLElement {
  const sender = row.sender.k === 'public' ? zapAuthor(row.sender.pubkey, row.author) : undefined;
  return h(
    'li',
    { class: 'zap-receipt', 'data-receipt': row.id },
    sender
      ? faceButton(sender, env, 'av xs')
      : h('span', { class: 'av xs zap-anon', 'aria-hidden': true }, icon('user')),
    h(
      'div',
      { class: 'zap-payer' },
      sender ? nameButton(sender, env) : h('span', null, t('zap.anonymous')),
      row.comment ? h('span', { class: 'muted', dir: 'auto' }, row.comment) : null,
    ),
    h(
      'span',
      { class: 'zap-share' },
      h(
        'span',
        { class: 'zap-receipt-amount' },
        t('zap.sats', { amount: zapSats(row.amountMsat) }),
      ),
      row.verification === 'ecash'
        ? h('small', { class: 'muted' }, ' ' + t('zap.receipt.ecash'))
        : null,
    ),
  );
}

export function zapRecipient(env: ViewEnv, author: Author, address?: string): HTMLElement {
  return h(
    'div',
    { class: 'zap-person' },
    faceButton(author, env, 'av'),
    h('bdi', { class: 'zap-recipient-name' }, displayName(author)),
    address ? h('bdi', { class: 'muted zap-address', title: address }, address) : null,
  );
}
