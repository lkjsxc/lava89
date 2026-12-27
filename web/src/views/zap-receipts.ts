import type { Author, ZapReceipt, ZapReceiptCursor, ZapTarget } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { getLang, t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { knownPerson, learnPerson } from '../shared/people.ts';
import { displayName, faceButton, how, nameButton, plainName } from './parts.ts';
import type { ViewEnv } from './registry.ts';
import { bindRowPointer } from './row-pointer.ts';

export function zapAuthor(pubkey: string, author?: Author): Author {
  return author ? learnPerson(author) : (knownPerson(pubkey) ?? { pubkey, name: '', npub: pubkey });
}

export const zapSats = (amountMsat: string | number): string =>
  new Intl.NumberFormat(getLang(), { maximumFractionDigits: 3 }).format(Number(amountMsat) / 1000);

/** Rows per request, newest first; Show older zaps asks for the next page before the oldest shown row. */
export const ZAP_RECEIPT_PAGE = 32;

export function createZapReceiptList(
  env: ViewEnv,
  target: ZapTarget,
  expected: () => { hashes: string[]; pending: boolean },
  accept: (rows: readonly ZapReceipt[]) => void,
) {
  const node = h('ul', { class: 'zap-receipts', 'aria-label': t('zap.receipts'), hidden: true });
  const total = h('div', { class: 'zap-line muted' });
  const older = h('button', { class: 'lnk zap-older', type: 'button', hidden: true });
  const root = h('div', { hidden: true }, total, node, older);
  let rows: readonly ZapReceipt[] = [];
  // Pages the reader asked for below the live head page; kept until the list is cleared.
  let past: readonly ZapReceipt[] = [];
  let next: ZapReceiptCursor | null = null;
  let pastNext: ZapReceiptCursor | null | undefined;
  let paging: 'idle' | 'loading' | 'failed' = 'idle';
  let pageRequest: { close(): void } | undefined;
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
    const byId = new Map<string, DisplayReceipt>();
    for (const row of [...rows, ...past, ...(local ? [local] : [])])
      if (!byId.has(row.id)) byId.set(row.id, row);
    const ordered = [...byId.values()].sort(
      (a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id),
    );
    // The head page refreshes; once older pages are loaded their own cursor continues the list.
    const cursor = pastNext === undefined ? next : pastNext;
    older.hidden = !cursor || ordered.length === 0;
    older.disabled = paging === 'loading';
    older.textContent = t(
      paging === 'loading'
        ? 'zap.receipts.loading'
        : paging === 'failed'
          ? 'zap.receipts.failed'
          : 'zap.receipts.older',
    );
    const drawn = JSON.stringify([ordered, amountMsat, local?.id, older.hidden, paging]);
    if (drawn === signature) return;
    signature = drawn;
    node.replaceChildren(...ordered.map((row) => zapReceiptRow(row, env)));
    node.hidden = ordered.length === 0;
    root.hidden = node.hidden;
    total.hidden = target.k !== 'event';
    total.textContent = `${t('zap.receipts')} · ${t('zap.sats', {
      amount: zapSats(Number(amountMsat) + Number(local?.amountMsat ?? 0)),
    })}`;
  }
  function stopHead(): void {
    generation++;
    clearTimeout(timer);
    request?.close();
    request = undefined;
  }
  /** Hidden or closed: no relay work continues, including an older page the reader asked for. */
  function pause(): void {
    stopHead();
    if (!pageRequest) return;
    pageRequest.close();
    pageRequest = undefined;
    paging = 'idle';
    draw();
  }
  function start(): void {
    stopHead();
    if (!env.visible.get()) return;
    const token = generation;
    const { hashes } = expected();
    request = env.engine.zaps?.receipts(
      { target, limit: ZAP_RECEIPT_PAGE, ...(hashes.length ? { paymentHashes: hashes } : {}) },
      (view) => {
        if (token !== generation) return;
        if (view.page) {
          rows = view.page.rows;
          next = view.page.more ? view.page.cursor : null;
          amountMsat = view.page.total.amountMsat;
          draw();
          accept(view.page.matching ?? rows);
        }
        clearTimeout(timer);
        if (view.phase !== 'loading') timer = setTimeout(start, expected().pending ? 2000 : 8000);
      },
    );
  }
  older.addEventListener('click', () => {
    const before = pastNext === undefined ? next : pastNext;
    if (!before || paging === 'loading') return;
    paging = 'loading';
    draw();
    const handle = env.engine.zaps?.receipts(
      { target, before, limit: ZAP_RECEIPT_PAGE },
      (view) => {
        if (view.phase === 'loading' || paging !== 'loading') return;
        pageRequest = undefined;
        if (!view.page) {
          paging = 'failed';
        } else {
          paging = 'idle';
          past = [...past, ...view.page.rows];
          pastNext = view.page.more ? view.page.cursor : null;
        }
        draw();
      },
    );
    if (!handle) (paging = 'failed'), draw();
    else if (paging === 'loading') pageRequest = handle;
  });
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
      pageRequest?.close();
      pageRequest = undefined;
      rows = [];
      past = [];
      next = null;
      pastNext = undefined;
      paging = 'idle';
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
  const amount = t('zap.sats', { amount: zapSats(row.amountMsat) });
  // A line of the payment form has no buttons of its own: a press opens the zap, where it can be answered (owner Post
  // 418302). An ecash zap is another kind of event, and an anonymous one names nobody to answer.
  const opens = sender !== undefined && row.verification !== 'ecash';
  const open = (e: MouseEvent): void => {
    if (sender) env.open('thread', { id: row.id, title: plainName(sender) }, how(e));
  };
  const line = h(
    'li',
    { class: opens ? 'zap-receipt opens' : 'zap-receipt', 'data-receipt': row.id },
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
      opens
        ? h(
            'button',
            {
              class: 'zap-receipt-amount',
              type: 'button',
              title: t('actx.open', { what: t('actx.what.zap') }),
              'aria-label': `${amount}, ${t('actx.open', { what: t('actx.what.zap') })}`,
            },
            amount,
          )
        : h('span', { class: 'zap-receipt-amount' }, amount),
      row.verification === 'ecash'
        ? h('small', { class: 'muted' }, ' ' + t('zap.receipt.ecash'))
        : null,
    ),
  );
  // The person's face and name keep their own press; the amount is the keyboard's way in.
  if (opens) bindRowPointer(line, 'button:not(.zap-receipt-amount), a', open);
  return line;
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
