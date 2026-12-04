import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { schnorr } from '@noble/curves/secp256k1.js';
import { bech32 } from '@scure/base';

const secret = (seed) => Buffer.alloc(32, seed);
export const pubkey = (seed) => Buffer.from(schnorr.getPublicKey(secret(seed))).toString('hex');
const nsec = (seed) => bech32.encode('nsec', bech32.toWords(secret(seed)));
export const reader = pubkey(1);
export const other = pubkey(2);
export const ada = pubkey(3);

export function seedRelay(fixture) {
  const created = Math.floor(Date.now() / 1000) - 45;
  function event(seed, kind, content, tags = [], advance = 0) {
    const event = { pubkey: pubkey(seed), kind, content, tags, created_at: created + advance };
    const id = createHash('sha256')
      .update(JSON.stringify([0, event.pubkey, event.created_at, kind, tags, content]))
      .digest('hex');
    const sig = Buffer.from(schnorr.sign(Buffer.from(id, 'hex'), secret(seed))).toString('hex');
    const signed = { ...event, id, sig };
    fixture.add(signed);
    return signed;
  }
  for (const [seed, name] of ['Nora', 'Iris', 'Ada', 'Bea', 'Cam', 'Dee'].entries()) {
    event(seed + 1, 0, JSON.stringify({ name }));
    event(seed + 1, 10002, '', [['r', fixture.relayUrl]]);
  }
  const notes = ['Ada', 'Bea', 'Cam', 'Dee'].map((name, index) =>
    event(index + 3, 1, `${name} wrote a note about the morning.`, [], 8 - index),
  );
  const own = event(1, 1, 'Nora wrote this note.', [], 9);
  for (const seed of [1, 2]) {
    event(seed, 3, '', [['p', ada]]);
    event(seed, 10000, '');
    event(seed, 10001, '', [['e', own.id]]);
    event(seed, 10003, '', [['e', own.id]]);
    event(seed, 10030, '', [['emoji', 'wave', 'https://fixture.invalid/wave.png']]);
  }
  return { notes, own };
}

export async function configure(ctx, relayUrl, width) {
  await ctx.addInitScript(
    ({ relayUrl, width, owners }) => {
      const pane = (id, tabs) => ({ type: 'pane', id, tabs, active: tabs[0] });
      const feed = pane('feed', ['global', 'settings', 'bookmarks']);
      const layout =
        width === 390
          ? feed
          : {
              type: 'split',
              id: 'root',
              dir: 'row',
              sizes: [0.6, 0.4],
              children: [feed, pane('second', ['home'])],
            };
      for (const family of ['guest', 'main'])
        localStorage.setItem(`lkjstr:layout:${family}`, JSON.stringify(layout));
      localStorage.setItem('lkjstr:migration', JSON.stringify('owner-audit-1'));
      for (const key of ['', ...owners])
        localStorage.setItem(
          `lkjstr:relays:${key}`,
          JSON.stringify([{ url: relayUrl, read: true, write: true, search: false }]),
        );

      const NativeWorker = window.SharedWorker;
      const history = [];
      let serial = 0,
        port;
      window.SharedWorker = class extends NativeWorker {
        constructor(...args) {
          super(...args);
          port = this.port;
          const post = port.postMessage.bind(port);
          port.postMessage = (msg, ...rest) => {
            if (msg.t === 'action.window' && msg.op === 'flush')
              history.push({
                t: 'fixture.flush',
                at: Date.now(),
                visibility: document.visibilityState,
              });
            post(msg, ...rest);
          };
          port.addEventListener('message', ({ data }) => {
            if (
              data.t === 'result' ||
              data.t === 'action.window' ||
              data.t === 'accounts' ||
              data.t === 'ready'
            ) {
              history.push({ ...data, at: Date.now() });
              if (history.length > 200) history.shift();
            }
          });
        }
      };
      const send = (message) => {
        const req = `case-${++serial}`;
        port.postMessage({ ...message, req });
        return req;
      };
      window.cancelFixture = { history, send, raw: (msg) => port.postMessage(msg) };
    },
    { relayUrl, width, owners: [reader, other] },
  );
}

export async function untilMessage(page, req, phase) {
  const message = await page.waitForFunction(
    ({ req, phase }) =>
      window.cancelFixture.history.find(
        (msg) =>
          msg.req === req &&
          (phase ? msg.t === 'action.window' && msg.phase === phase : msg.t === 'result'),
      ),
    { req, phase },
    { timeout: 45000 },
  );
  return message.jsonValue();
}
export async function send(page, message) {
  return page.evaluate((msg) => window.cancelFixture.send(msg), message);
}
export async function act(page, action) {
  return untilMessage(page, await send(page, { t: 'act', action }));
}
export async function choose(page, pubkey) {
  assert.equal((await act(page, { a: 'account.use', pubkey })).ok, true);
  await page.waitForFunction(
    (key) =>
      window.cancelFixture.history.filter((msg) => msg.t === 'accounts').at(-1)?.active === key,
    pubkey,
  );
}
export async function begin(ctx, base, second = true) {
  const page = await ctx.newPage();
  page.setDefaultTimeout(12000);
  await page.goto(base);
  await page.waitForFunction(() =>
    window.cancelFixture?.history.some((msg) => msg.t === 'ready' && msg.version >= 30),
  );
  if (second) {
    for (const seed of [1, 2])
      assert.equal((await act(page, { a: 'account.add', how: 'key', key: nsec(seed) })).ok, true);
    await choose(page, reader);
  }
  return page;
}
export async function mute(page, event, name, lang, width, forCapture = false) {
  const row = page
    .locator(`.view[data-kind="global"]:visible .note[data-note="${event.id}"]`)
    .first();
  await row.getByText(event.content, { exact: true }).waitFor();
  await row.locator('.nhead').getByRole('button', { name, exact: true }).waitFor();
  await row.scrollIntoViewIfNeeded();
  if (width === 390 && !forCapture) await wait(450);
  const tap = (target) =>
    forCapture
      ? target.evaluate((el) => {
          el.focus({ preventScroll: true });
          el.click();
        })
      : width === 390
        ? target.tap()
        : target.click();
  await tap(row.locator('.a-more'));
  const label = lang === 'ja' ? `${name} をミュート` : `Mute ${name}`;
  await tap(
    page
      .locator('.menu :is(button,[role="menuitem"])')
      .filter({ hasText: new RegExp(`^${label}$`) }),
  );
  return row;
}
