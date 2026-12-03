// Real Worker and loopback relay; hold the actual Unicode response until
// pointerdown. Observe both the original DOM target and native hit-testing.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { WebSocketServer } from 'ws';
import { fakeRelay } from '../../scripts/browser-relay.mjs';
import { signed } from '../../scripts/nostr/test-fixture.mjs';
import { installExtension } from './smoke-visitors.mjs';

const root = resolve(import.meta.dirname, '../..');
const dist = resolve(process.argv[2] ?? resolve(root, 'dist'));
const now = Math.floor(Date.now() / 1000);
const event = (kind, content, tags = [], time = now) => signed(content, '', time, { kind, tags });
const target = event(1, 'Emoji press fixture');
let fake = fakeRelay({ maxEvents: 1000 });
const relay = createServer();
const sockets = new WebSocketServer({ server: relay });
let live = false;
let deliveries = 0;
sockets.on('connection', (socket) =>
  fake.route({
    send: (text) => {
      const [type, , e] = JSON.parse(text);
      if (live && type === 'EVENT' && e.content.startsWith('Streaming fixture ')) deliveries++;
      socket.send(text);
    },
    onMessage: (fn) => socket.on('message', fn),
    onClose: (fn) => socket.on('close', fn),
  }),
);
relay.listen(0, '127.0.0.1');
await once(relay, 'listening');
const relayUrl = `ws://127.0.0.1:${relay.address().port}`;
function seedRelay() {
  fake = fakeRelay({ maxEvents: 1000 });
  fake.add(event(0, '{"name":"Emoji fixture"}'));
  fake.add(event(10002, '', [['r', relayUrl]]));
  fake.add(event(3, '', [['p', target.pubkey]]));
  fake.add(target);
  fake.add(
    event(
      7,
      '+',
      [
        ['e', target.id],
        ['p', target.pubkey],
      ],
      now - 1,
    ),
  );
}
const server = spawn(process.execPath, [
  resolve(root, 'web/scripts/serve.ts'),
  `--dist=${dist}`,
  '--port=0',
  `--test-relay=${relayUrl}`,
]);
server.stderr.resume();
const [address] = await once(server.stdout, 'data');
const base = String(address).trim();
const errors = [];
const results = [];
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
let serial = 0;
let timer;
let browser;
try {
  browser = await chromium.launch({
    executablePath: process.env.LAVA89_CHROME || process.env.LKJSTR_CHROME,
    args: ['--no-sandbox', '--disable-background-networking'],
  });
  for (const width of [1440, 390]) {
    const phone = width === 390;
    for (const entry of ['compose', 'note']) {
      for (const streaming of [false, true]) {
        // On quiet runs exercise a search-result cell; on streaming runs
        // exercise a category button with a search already entered.
        const categoryRace = streaming;
        const run = { width, entry, streaming, control: categoryRace ? 'category' : 'search cell' };
        results.push(run);
        seedRelay();
        const context = await browser.newContext({
          viewport: { width, height: phone ? 844 : 900 },
          locale: 'en-US',
          isMobile: phone,
          hasTouch: phone,
          serviceWorkers: 'block',
          reducedMotion: 'reduce',
        });
        let release;
        let requested = false;
        const held = new Promise((done) => {
          release = done;
        });
        try {
          await context.route('**/*', async (route) => {
            const url = route.request().url();
            if (!url.startsWith(`${base}/`)) return route.abort();
            if (/\/emoji-[a-f0-9]+\.json$/.test(url)) {
              requested = true;
              await held;
            }
            return route.continue();
          });
          await context.exposeFunction('fixtureSign', (e) =>
            event(e.kind, e.content, e.tags, e.created_at),
          );
          await installExtension(context, relayUrl, target.pubkey, errors);
          await context.addInitScript((phone) => {
            if (location.protocol !== 'http:' || self !== top) return;
            const tile = (id, tabs) => ({ type: 'pane', id, tabs, active: tabs[0] });
            localStorage.setItem('lkjstr:migration', JSON.stringify('owner-audit-1'));
            localStorage.setItem('lkjstr:layout:guest', JSON.stringify(tile('g', ['global'])));
            localStorage.setItem(
              'lkjstr:layout:main',
              JSON.stringify({
                type: 'split',
                id: 'root',
                dir: phone ? 'col' : 'row',
                sizes: [0.5, 0.5],
                children: [
                  tile('a', ['home']),
                  { ...tile('b', ['compose']), ...(phone ? { zoom: 'min' } : {}) },
                ],
              }),
            );
            const native = Response.prototype.json;
            Response.prototype.json = async function () {
              const result = await native.call(this);
              if (/\/emoji-[a-f0-9]+\.json$/.test(this.url))
                setTimeout(() => {
                  window.tableParsed = true;
                }, 0);
              return result;
            };
            const describe = (node) =>
              node && [
                node.nodeName,
                node.getAttribute?.('class'),
                node.getAttribute?.('aria-label'),
              ];
            for (const name of ['pointerdown', 'pointerup', 'pointercancel', 'click']) {
              window.addEventListener(
                name,
                (e) => {
                  const p = window.pressProbe;
                  if (!p) return;
                  if (name === 'pointerdown') p.node = e.target.closest('button') ?? p.node;
                  p.events.push({
                    name,
                    target: describe(e.target),
                    original: e.composedPath().includes(p.node),
                    connected: p.node.isConnected,
                    hit: describe(document.elementFromPoint(p.x, p.y)),
                  });
                },
                true,
              );
            }
          }, phone);
          const page = await context.newPage();
          page.setDefaultTimeout(10000);
          const session = phone ? await context.newCDPSession(page) : undefined;
          const tap = async (locator) => {
            if (phone) await locator.tap();
            else await locator.click();
          };
          await page.goto(base);
          await tap(page.locator('.acct.out'));
          await tap(page.locator('[data-f="extension"]:visible'));
          const note = page.locator(
            `.view[data-kind="home"]:visible .note[data-note="${target.id}"]`,
          );
          await note.waitFor();
          await note.locator('.rchip').first().waitFor();
          run.chipPlus = await note.locator('.chips button:not(.rchip)').count();
          const deliveriesBefore = deliveries;
          if (streaming) {
            live = true;
            timer = setInterval(() => {
              // Deliver new rows without pushing the note used to reopen the picker out of Home's window.
              fake.add(event(1, `Streaming fixture ${++serial}`, [], target.created_at - 1));
            }, 100);
            for (let attempt = 0; attempt < 100 && deliveries === deliveriesBefore; attempt++)
              await pause(25);
          }
          const compose = page.locator('.view[data-kind="compose"]:visible');
          if (entry === 'compose') {
            if (phone) {
              await tap(page.locator('.pane.min .tab[data-view="compose"]'));
              await page.locator('.post-layer').locator(compose).waitFor();
            }
            await compose.waitFor();
          }
          const anchor =
            entry === 'compose' ? compose.locator('.icon:has(.i-smile)') : note.locator('.a-smile');
          const panel = page.locator('.epick');
          const input = panel.locator('input');
          const open = async () => {
            await tap(anchor);
            await panel.waitFor();
          };
          await open();
          const rect = await panel.boundingBox();
          run.panel = rect;
          assert(rect.x >= 0 && rect.y >= 0 && rect.x + rect.width <= width + 1);
          await input.fill('heart');
          const cell = panel.locator('.ecell').first();
          await cell.waitFor();
          // Search does not redraw the toolbar, so Custom remains available.
          const press = categoryRace ? panel.locator('.ecats [data-section="custom"]') : cell;
          let box;
          for (let attempt = 0; attempt < 20 && !box; attempt++) {
            box = await press.boundingBox();
            if (!box) await pause(20);
          }
          assert(box, 'press target visible');
          const x = box.x + box.width / 2,
            y = box.y + box.height / 2;
          assert(
            await press.evaluate(
              (node, { x, y }) => node.contains(document.elementFromPoint(x, y)),
              { x, y },
            ),
            'the picker control receives input at its visible center',
          );
          const expected = await cell.innerText();
          await press.evaluate(
            (node, { x, y }) => {
              window.pressProbe = { node, x, y, events: [] };
            },
            { x, y },
          );
          if (phone) {
            await session.send('Input.dispatchTouchEvent', {
              type: 'touchStart',
              touchPoints: [{ x, y }],
            });
          } else {
            await page.mouse.move(x, y);
            await page.mouse.down();
          }
          // The unmodified response is from the local production build.
          assert(requested, 'Unicode table request must be outstanding');
          release();
          await page.waitForFunction(() => window.tableParsed === true, undefined, {
            timeout: 4000,
          });
          if (phone)
            await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
          else await page.mouse.up();
          await pause(80);
          run.trace = await page.evaluate(() => {
            const { node, events } = window.pressProbe;
            window.pressProbe = undefined;
            return { connected: node.isConnected, events };
          });
          run.activated = categoryRace
            ? (await panel.isVisible()) && (await input.inputValue()) === ''
            : !(await panel.isVisible());
          if (!categoryRace && run.activated && entry === 'compose')
            run.activated = (await compose.locator('textarea').inputValue()).includes(expected);
          if (!categoryRace && run.activated && entry === 'note')
            run.activated =
              (await note
                .locator('.rchip[aria-pressed="true"]')
                .filter({ hasText: expected })
                .count()) > 0;

          // The full table must still arrive, and the other input paths work.
          // Reopen if the choice closed the panel; select a category near the
          // tile edge, scroll the grid, and pick a cell in its scrolled viewport.
          if (!(await panel.isVisible())) await open();
          await panel.locator('.ecats [data-section="cat:0"]').waitFor();
          await tap(panel.locator('.ecats [data-section="cat:0"]'));
          const grid = panel.locator('.egrid');
          await grid.evaluate((g) => {
            g.scrollTop += 130;
          });
          await pause(60);
          run.scrolled = await grid.evaluate((g) => g.scrollTop > 0);
          const index = await grid.locator('.ecell').evaluateAll((cells) => {
            const gridRect = cells[0].closest('.egrid').getBoundingClientRect();
            return cells.find((cell) => {
              const rect = cell.getBoundingClientRect();
              return rect.top >= gridRect.top + 6 && rect.bottom <= gridRect.bottom - 6;
            })?.dataset.i;
          });
          assert(index !== undefined, 'scrolled cell visible');
          await tap(grid.locator(`.ecell[data-i="${index}"]`));
          run.scrolledPick = !(await panel.isVisible());
          await open();
          await input.fill('smiling face');
          await panel.locator('.ecell').first().waitFor();
          await tap(panel.locator('.ecell').first());
          run.normal = !(await panel.isVisible());
          run.deliveries = deliveries - deliveriesBefore;
        } catch (error) {
          run.error = String(error);
        } finally {
          release();
          clearInterval(timer);
          live = false;
          await context.close();
        }
        console.log(JSON.stringify(run));
      }
    }
  }
} finally {
  clearInterval(timer);
  await browser?.close();
  server.kill();
  for (const socket of sockets.clients) socket.terminate();
  sockets.close();
  relay.close();
}
assert.equal(errors.length, 0, 'browser errors');
assert(
  results.every(
    (r) =>
      r.activated &&
      r.normal &&
      r.scrolled &&
      r.scrolledPick &&
      !r.error &&
      r.trace.events.some((e) => e.name === 'click' && e.original && e.connected) &&
      (!r.streaming || r.deliveries > 0),
  ),
  'emoji press regression',
);
console.log('ok emoji press');
