// Real-engine browser check (owner Posts 195876 and 198021, 2026-12-10): the production bundle against a loopback relay
// that holds one long-form article, two NIP-22 comments on it, a kind 1 reply and a note quoting it by naddr. In the
// article's tab, a press anywhere on the article (title, words, heading, list, quote, picture frame, margins, meta)
// opens nothing; a comment under it still opens its own thread. Chosen again from Global, the article opens in a
// second tab (an open item's tab is not brought to the front); a mouse double-click opens it once. The same holds
// for the article opened from the naddr quote. At 390 and 1440 wide, with a mouse and with touch.
// Needs `pnpm --dir web build:real` first (it serves ../dist).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { chromium } from 'playwright-core';
import { schnorr } from '../../node_modules/@noble/curves/secp256k1.js';
import { WebSocketServer } from '../../node_modules/ws/wrapper.mjs';
import { matchesActFilter } from '../../scripts/engine-acts-relay.mjs';
import { browserTmp } from './browser-tmp.ts';
import { bech32 } from './smoke-visitors.mjs';

const root = new URL('../../', import.meta.url).pathname;
process.env.TMPDIR = browserTmp(process.env.TMPDIR ?? `${root}tmp/temp`);
const chrome =
  process.env.LAVA89_CHROME ??
  `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`;

const now = Math.floor(Date.now() / 1000) - 1000;
function sign(seed, template) {
  const secret = Buffer.alloc(32, seed);
  const pubkey = Buffer.from(schnorr.getPublicKey(secret)).toString('hex');
  const { created_at, kind, tags, content } = template;
  const id = createHash('sha256')
    .update(JSON.stringify([0, pubkey, created_at, kind, tags, content]))
    .digest('hex');
  const sig = Buffer.from(schnorr.sign(Buffer.from(id, 'hex'), secret)).toString('hex');
  return { id, pubkey, created_at, kind, tags, content, sig };
}
const make = (seed, kind, content, tags = [], offset = 0) =>
  sign(seed, { created_at: now + offset, kind, tags, content });

const filler = (words, n) => `${words} `.repeat(n).trim();
const body = [
  'Morning light is soft and the streets are quiet.',
  '## The lens',
  'One *fixed* lens makes you walk closer. It keeps the bag light and the mind on the street.',
  '- wake early\n- walk slowly\n- look up',
  '> The best camera is the one you carry.',
  '![street](https://img.invalid/street.png)',
  filler('Lorem ipsum dolor sit amet, consectetur adipiscing elit.', 12),
  '## Afterwards',
  filler('Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.', 10),
].join('\n\n');
const article = make(
  2,
  30023,
  body,
  [
    ['d', 'walk'],
    ['title', 'Morning walks real'],
    ['summary', 'Walking with one lens'],
    ['t', 'photo'],
    ['published_at', String(now)],
  ],
  10,
);
const author = article.pubkey;
const address = `30023:${author}:walk`;
const kind = Buffer.alloc(4);
kind.writeUInt32BE(30023);
const tlv = [
  [0, Buffer.from('walk')],
  [2, Buffer.from(author, 'hex')],
  [3, kind],
].map(([type, value]) => Buffer.concat([Buffer.from([type, value.length]), value]));
const naddr = bech32('naddr', Buffer.concat(tlv).toString('hex'));
const comment = make(
  8,
  1111,
  'Lovely article, thanks',
  [
    ['A', address],
    ['K', '30023'],
    ['P', author],
    ['a', address],
    ['e', article.id],
    ['k', '30023'],
    ['p', author],
  ],
  20,
);
const answer = make(
  9,
  1111,
  'Agreed with this comment',
  [
    ['A', address],
    ['K', '30023'],
    ['P', author],
    ['e', comment.id],
    ['k', '1111'],
    ['p', comment.pubkey],
  ],
  21,
);
const reply = make(
  9,
  1,
  'A kind one reply to the article',
  [
    ['a', address, '', 'root'],
    ['e', article.id, '', 'root'],
    ['p', author],
  ],
  22,
);
const quote = make(
  9,
  1,
  `Read this nostr:${naddr}`,
  [
    ['a', address],
    ['q', article.id],
  ],
  30,
);
const profiles = [2, 8, 9].map((seed) =>
  make(seed, 0, JSON.stringify({ name: `Fixture ${seed}` })),
);
const catalog = [article, comment, answer, reply, quote, ...profiles];

const server = createServer((_, res) =>
  res.end(JSON.stringify({ limitation: { max_limit: 200 } })),
);
new WebSocketServer({ server }).on('connection', (socket) => {
  socket.on('message', (raw) => {
    const [type, value, ...filters] = JSON.parse(String(raw));
    const send = (data) => socket.readyState === 1 && socket.send(JSON.stringify(data));
    if (type === 'REQ') {
      for (const f of filters)
        for (const e of catalog
          .filter((e) => matchesActFilter(e, f))
          .slice(0, Math.min(f.limit ?? 200, 200)))
          send(['EVENT', value, e]);
      send(['EOSE', value]);
    } else if (type === 'EVENT') send(['OK', value.id, true, '']);
  });
});

/** Nothing a reader means to press: links, buttons, fields, pictures, chips, faces. */
const CONTROL =
  'a, button, input, textarea, select, img, video, canvas, summary, label, [role=link], [role=button], .chip, .av, .amedia';

async function run(browser, base, relay, width, touch) {
  const tag = `${width}/${touch ? 'touch' : 'mouse'}:`;
  const ctx = await browser.newContext({
    viewport: { width, height: width === 390 ? 844 : 900 },
    hasTouch: touch,
    isMobile: touch && width === 390,
    locale: 'en-US',
    serviceWorkers: 'block',
    reducedMotion: 'reduce',
  });
  try {
    await ctx.route('**/*', (route) =>
      route.request().url().startsWith(`${base}/`) ? route.continue() : route.abort(),
    );
    await ctx.addInitScript((url) => {
      if (location.protocol !== 'http:') return;
      const put = (key, value) => localStorage.setItem(key, JSON.stringify(value));
      localStorage.setItem('lkjstr:settings', '{"theme":"light","language":"en"}');
      put('lkjstr:migration', 'owner-audit-1');
      put('lkjstr:layout:guest', { type: 'pane', id: 'g', tabs: ['global'], active: 'global' });
      put('lkjstr:relays:', [{ url, read: true, write: false, search: false }]);
    }, relay);
    const page = await ctx.newPage();
    page.setDefaultTimeout(20000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(base);
    const press = (target) => (touch ? target.tap() : target.click());
    const threads = () => page.locator('.tab[data-view^="thread"]').count();
    const global = page.locator('.view[data-kind="global"]:visible');
    const row = (event) => global.locator(`article[data-note="${event.id}"]`).first();
    // At a reader's pace: a tap on a tab is still the tab strip's for a moment after it lifts.
    const toGlobal = async () => {
      await press(page.locator('.tab[data-view="global"]').first());
      await page.waitForTimeout(300);
    };
    /** Close every article tab but the first and show it. */
    const keepOne = async () => {
      while ((await threads()) > 1) {
        await press(page.locator('.tab[data-view^="thread"]').last());
        await page.keyboard.press('Escape');
        await page.waitForTimeout(200);
      }
      await press(page.locator('.tab[data-view^="thread"]').first());
    };
    await row(quote).waitFor();
    await row(article).waitFor();
    // The list settles first: the quote's card and the faces arrive after the rows and move them.
    await page.waitForTimeout(1500);

    // Case 1: chosen again from Global, the article opens a second tab; a mouse double-click opens it once.
    await press(row(article).locator('.atitle'));
    const view = page.locator('.view[data-kind="thread"]:visible');
    await view.locator('.note.th-focus .aprose').waitFor();
    assert.equal(await threads(), 1, `${tag} the card opens the article`);
    await toGlobal();
    await press(row(article).locator('.atitle'));
    await page.waitForFunction(
      () => document.querySelectorAll('.tab[data-view^="thread"]').length === 2,
    );
    assert.match(
      await page.locator('.tab.active').getAttribute('data-view'),
      /^thread/,
      `${tag} the second tab is in front`,
    );
    if (!touch) {
      await toGlobal();
      await row(article).locator('.atitle').dblclick();
      await page.waitForTimeout(500);
      assert.equal(await threads(), 3, `${tag} a double-click opens the article once`);
    }
    await keepOne();

    // Case 2: in the article's tab, presses on the article open nothing; a comment opens its own thread.
    const sweep = async (label) => {
      const focus = view.locator('.note.th-focus');
      await focus.locator('.aprose').waitFor();
      await page.waitForTimeout(800);
      const before = await threads();
      let pressed = 0;
      const scroller = await view.evaluateHandle((v) => {
        for (const e of v.querySelectorAll('*'))
          if (
            /(auto|scroll)/.test(getComputedStyle(e).overflowY) &&
            e.scrollHeight > e.clientHeight + 4
          )
            return e;
        return v;
      });
      for (let screen = 0; screen < 8; screen++) {
        const box = await view.boundingBox();
        for (let gy = 0.06; gy < 1; gy += 0.11)
          for (let gx = 0.02; gx < 1; gx += 0.19) {
            const x = box.x + box.width * gx;
            const y = box.y + box.height * gy;
            const at = await page.evaluate(
              ([x, y, control]) => {
                const e = document.elementFromPoint(x, y);
                if (!e?.closest('.note.th-focus') || e.closest(control)) return null;
                return `${e.tagName.toLowerCase()}.${String(e.className).split(' ')[0]}`;
              },
              [x, y, CONTROL],
            );
            if (!at) continue;
            pressed++;
            if (touch) await page.touchscreen.tap(x, y);
            else await page.mouse.click(x, y);
            await page.waitForTimeout(120);
            assert.equal(
              await threads(),
              before,
              `${tag} ${label}: pressing the article at ${at} (${Math.round(x)},${Math.round(y)}) opened it again`,
            );
            // A tap can land on a face, picture or hashtag beside the point (Chrome's touch adjustment): those are
            // other places and may open. Escape closes one and brings back the article.
            if (!/^thread/.test(await page.locator('.tab.active').getAttribute('data-view'))) {
              assert.ok(
                touch,
                `${tag} ${label}: a mouse press on the article at ${at} opened something`,
              );
              await page.keyboard.press('Escape');
              await page.locator('.tab.active[data-view^="thread"]').waitFor();
            }
          }
        const moved = await scroller.evaluate((s) => {
          const top = s.scrollTop;
          s.scrollTop += s.clientHeight * 0.8;
          return s.scrollTop !== top;
        });
        if (!moved) break;
        await page.waitForTimeout(150);
      }
      assert.ok(pressed > 20, `${tag} ${label}: the article was pressed (${pressed})`);
      const said = view.locator(`article[data-note="${comment.id}"] .text`).first();
      await said.scrollIntoViewIfNeeded();
      await press(said);
      await page.waitForFunction(
        (n) => document.querySelectorAll('.tab[data-view^="thread"]').length === n,
        before + 1,
      );
      await keepOne();
    };
    await sweep('opened from its card');

    // The same article opened from the naddr quote in a note.
    await toGlobal();
    await press(row(quote).locator('.aqcard'));
    await page.waitForFunction(
      () => document.querySelectorAll('.tab[data-view^="thread"]').length === 2,
    );
    await page.locator('.tab.active[data-view^="thread"]').waitFor();
    await sweep('opened from a quote');
    assert.deepEqual(errors, [], `${tag} page errors`);
  } catch (error) {
    const shot = `${root}tmp/check-article-tabs-${width}-${touch ? 'touch' : 'mouse'}.png`;
    await ctx
      .pages()[0]
      ?.screenshot({ path: shot })
      .catch(() => {});
    console.error(`${tag} failed; screen at ${shot}`);
    throw error;
  } finally {
    await ctx.close();
  }
}

server.listen(0, '127.0.0.1');
await once(server, 'listening');
const relay = `ws://127.0.0.1:${server.address().port}`;
const app = spawn(
  process.execPath,
  [`${root}web/scripts/serve.ts`, '--port=0', `--test-relay=${relay}`, `--dist=${root}dist`],
  { stdio: ['ignore', 'pipe', 'inherit'], cwd: root },
);
let browser;
try {
  const base = String((await once(app.stdout, 'data'))[0]).trim();
  browser = await chromium.launch({
    executablePath: chrome,
    args: ['--no-sandbox', '--disable-background-networking'],
  });
  for (const width of [390, 1440])
    for (const touch of [false, true]) await run(browser, base, relay, width, touch);
} finally {
  await browser?.close();
  app.kill();
  server.close();
}
console.log('ok check article tabs (real engine)');
