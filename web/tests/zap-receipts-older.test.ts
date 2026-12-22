import { expect, it } from 'vitest';
import type { ZapReceipt, ZapReceiptInput, ZapReceiptView } from '../src/engine/protocol.ts';
import { setLang } from '../src/shared/i18n.ts';
import type { ViewEnv } from '../src/views/registry.ts';
import { createZapReceiptList, ZAP_RECEIPT_PAGE } from '../src/views/zap-receipts.ts';

const target = { k: 'event', id: 'e'.repeat(64) } as const;
const receipt = (n: number): ZapReceipt =>
  ({
    id: `r${String(n).padStart(3, '0')}`,
    createdAt: 1_700_000_000_000 - n * 1000,
    target,
    sender: { k: 'anonymous' },
    recipient: 'b'.repeat(64),
    amountMsat: '1000',
    verification: 'provider-authorized',
    recipientProfile: '',
    providerEndpoint: '',
  }) as unknown as ZapReceipt;
const all = Array.from({ length: 70 }, (_, n) => receipt(n));

function page(query: ZapReceiptInput): ZapReceiptView {
  const before = query.before;
  const rest = all.filter(
    (r) =>
      !before ||
      r.createdAt < before.at * 1000 ||
      (r.createdAt === before.at * 1000 && r.id < before.id),
  );
  const rows = rest.slice(0, query.limit);
  const last = rows.at(-1);
  const more = rest.length > rows.length;
  return {
    target,
    phase: 'ready',
    error: null,
    coverage: 'observed',
    page: {
      target,
      rows,
      total: {
        amountMsat: '70000',
        sats: 70,
        receipts: 70,
        unverified: 0,
        phase: 'ready',
        limited: false,
      },
      cursor: more && last ? { at: last.createdAt / 1000, id: last.id } : null,
      more,
    },
  } as ZapReceiptView;
}

it('lists every retained zap through Show older zaps, then hides the button at the end', () => {
  setLang('en');
  const queries: ZapReceiptInput[] = [];
  const env = {
    visible: { get: () => true },
    engine: {
      zaps: {
        receipts(query: ZapReceiptInput, receive: (view: ZapReceiptView) => void) {
          queries.push(query);
          receive({ target, phase: 'loading', error: null, coverage: 'loading', page: null });
          receive(page(query));
          return { close() {} };
        },
      },
    },
  } as unknown as ViewEnv;
  const list = createZapReceiptList(
    env,
    target,
    () => ({ hashes: [], pending: false }),
    () => {},
  );
  list.start();
  const items = () => list.node.querySelectorAll('.zap-receipt').length;
  const older = list.node.querySelector<HTMLButtonElement>('.zap-older');
  expect(items()).toBe(ZAP_RECEIPT_PAGE);
  expect(older?.hidden).toBe(false);
  expect(older?.textContent).toBe('Show older zaps');
  older?.click();
  expect(items()).toBe(ZAP_RECEIPT_PAGE * 2);
  expect(queries[1]?.before).toEqual({ at: all[31]!.createdAt / 1000, id: all[31]!.id });
  older?.click();
  expect(items()).toBe(70);
  expect(older?.hidden).toBe(true);
  // The live head refresh keeps the older pages the reader opened.
  list.start();
  expect(items()).toBe(70);
  const ids = [...list.node.querySelectorAll<HTMLElement>('.zap-receipt')].map(
    (n) => n.dataset.receipt,
  );
  expect(ids).toEqual(all.map((r) => r.id));
});

it('says when an older page failed and lets the reader try again', () => {
  setLang('en');
  let fail = true;
  const env = {
    visible: { get: () => true },
    engine: {
      zaps: {
        receipts(query: ZapReceiptInput, receive: (view: ZapReceiptView) => void) {
          if (query.before && fail)
            receive({ target, phase: 'failed', error: 'network', coverage: 'failed', page: null });
          else receive(page(query));
          return { close() {} };
        },
      },
    },
  } as unknown as ViewEnv;
  const list = createZapReceiptList(
    env,
    target,
    () => ({ hashes: [], pending: false }),
    () => {},
  );
  list.start();
  const older = list.node.querySelector<HTMLButtonElement>('.zap-older');
  older?.click();
  expect(older?.textContent).toBe('Couldn’t load older zaps. Try again');
  expect(older?.disabled).toBe(false);
  fail = false;
  older?.click();
  expect(list.node.querySelectorAll('.zap-receipt').length).toBe(ZAP_RECEIPT_PAGE * 2);
  expect(older?.textContent).toBe('Show older zaps');
});
