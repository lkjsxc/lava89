// A renewed invoice: the one it replaces may still settle, and it asks for the same money.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ActResult } from '../src/engine/client.ts';
import type { Action, ZapInvoice, ZapReceiptView } from '../src/engine/protocol.ts';
import { setLang } from '../src/shared/i18n.ts';
import { createSignal } from '../src/shared/signal.ts';
import { saveViewState } from '../src/shared/view-state.ts';
import type { ViewEnv } from '../src/views/registry.ts';
import { mountZapTab } from '../src/views/zap-tab.ts';

vi.mock('qrcode', () => ({ default: { toCanvas: vi.fn(() => Promise.resolve()) } }));

const alice = 'a'.repeat(64);
const bob = 'b'.repeat(64);
const recipient = 'c'.repeat(64);
const provider = 'd'.repeat(64);
const target = { k: 'profile', pubkey: recipient } as const;
type Intent = Extract<Action, { a: 'zap.invoice' }>['intent'];
let unmount = () => {};

function setup() {
  const who = (active: string) => ({
    active,
    accounts: [alice, bob].map((pubkey) => ({
      author: { pubkey, name: pubkey[0], npub: pubkey },
      signer: 'extension',
    })),
  });
  const accounts = createSignal(who(alice));
  const intents: Intent[] = [];
  const issued: ZapInvoice[] = [];
  let paid: { invoice: ZapInvoice; by: string } | undefined;
  const engine = {
    accounts,
    me: () => accounts.get().active,
    info: createSignal({ version: 27 }),
    act: async (action: Action): Promise<ActResult> => {
      if (action.a !== 'zap.invoice') throw new Error(action.a);
      const { amountMsat } = action.intent;
      const serial = String(intents.push(action.intent));
      const invoice: ZapInvoice = {
        state: 'unpaid',
        recipient,
        provider,
        target,
        amountMsat,
        invoice: `made-up-invoice-${serial}`,
        paymentHash: serial.repeat(64),
        requestId: serial.repeat(64),
        expiresAt: Date.now() + 60_000,
        successAction: null,
      };
      issued.push(invoice);
      const zapIntent = { state: 'unpaid', target, amountMsat, invoices: [invoice] } as const;
      return { t: 'result', req: serial, ok: true, zapIntent };
    },
    zaps: {
      quote({ amountMsat }: { amountMsat: number }, receive: (quote: unknown) => void) {
        const row = { pubkey: recipient, phase: 'ready', amountMsat, commentAllowed: 60 };
        receive({ target, phase: 'ready', error: null, recipients: [row] });
        return { close() {} };
      },
      receipts(query: { paymentHashes?: string[] }, receive: (view: ZapReceiptView) => void) {
        // As the engine does: a receipt outside the newest page is found by the payment hashes asked for.
        const matching =
          paid && query.paymentHashes?.includes(paid.invoice.paymentHash)
            ? [
                {
                  ...paid.invoice,
                  id: 'e'.repeat(64),
                  createdAt: Date.now(),
                  amountMsat: String(paid.invoice.amountMsat),
                  sender: { k: 'public', pubkey: paid.by },
                },
              ]
            : [];
        const page = { target, rows: [], total: { amountMsat: '0' }, more: false, matching };
        receive({ target, phase: 'ready', page } as unknown as ZapReceiptView);
        return { close() {} };
      },
    },
  };
  let el: HTMLElement;
  const env = {
    engine,
    instance: 'zap-1',
    visible: createSignal(true),
    setTitle() {},
    open() {},
  } as unknown as ViewEnv;
  const mount = (): void => {
    el = document.body.appendChild(document.createElement('div'));
    unmount = mountZapTab(el, env);
  };
  saveViewState('zap-1', { target, author: { pubkey: recipient, name: 'carol', npub: '' } });
  mount();
  const button = (name: string) =>
    [...el.querySelectorAll('button')].find((b) => b.textContent === name)!;
  return {
    intents,
    issued,
    reload() {
      unmount();
      el.remove();
      mount();
    },
    line: () => el.querySelector('.zap-line[role="status"]')?.textContent,
    handoff: () => el.querySelector('.zap-payment:not([hidden]) .zap-handoff'),
    become: (active: string) => accounts.set(who(active)),
    settle: (invoice: ZapInvoice, by: string) => (paid = { invoice, by }),
    say(text: string) {
      const field = el.querySelector<HTMLInputElement>('.zap-comment')!;
      field.value = text;
      field.dispatchEvent(new Event('input'));
    },
    async press(name: string) {
      const b = button(name);
      if (b.type === 'submit') b.form!.dispatchEvent(new Event('submit', { cancelable: true }));
      else b.click();
      await vi.advanceTimersByTimeAsync(0);
    },
  };
}

beforeEach(() => {
  localStorage.clear();
  setLang('en');
  vi.useFakeTimers();
});
afterEach(() => {
  unmount();
  document.body.replaceChildren();
  vi.useRealTimers();
});

it('takes the receipt of an invoice paid just before it was renewed', async () => {
  const zap = setup();
  await zap.press('100');
  await zap.press('Zap 100 sats');
  await vi.advanceTimersByTimeAsync(60_000);
  await zap.press('New invoice');
  expect(zap.issued).toHaveLength(2);
  zap.settle(zap.issued[0]!, alice);
  await vi.advanceTimersByTimeAsync(4000);
  expect(zap.line()).toBe('Zapped 100 sats');
  expect(zap.handoff()).toBeNull();
});

it('still takes that receipt after a reload', async () => {
  const zap = setup();
  await zap.press('100');
  await zap.press('Zap 100 sats');
  await vi.advanceTimersByTimeAsync(60_000);
  await zap.press('New invoice');
  zap.reload();
  zap.settle(zap.issued[0]!, alice);
  await vi.advanceTimersByTimeAsync(4000);
  expect(zap.line()).toBe('Zapped 100 sats');
});

it('renews an invoice for its own amount and comment after another account used the tab', async () => {
  const zap = setup();
  await zap.press('100');
  zap.say('from alice');
  await zap.press('Zap 100 sats');
  zap.become(bob);
  await zap.press('5k');
  zap.say('from bob');
  zap.become(alice);
  expect(zap.line()).toContain('100 sats');
  await vi.advanceTimersByTimeAsync(60_000);
  await zap.press('New invoice');
  expect(zap.intents[1]).toEqual({
    target,
    recipient,
    amountMsat: 100_000,
    comment: 'from alice',
  });
});
