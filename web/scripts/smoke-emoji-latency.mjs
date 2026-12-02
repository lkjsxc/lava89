// Exercise the exact release picker with delayed, locally supplied relay and image responses.
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { postFixture } from './smoke-post-latency-fixture.mjs';
import { installExtension } from './smoke-visitors.mjs';

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jG9sAAAAASUVORK5CYII=',
  'base64',
);
const imageHost = 'https://emoji-latency.invalid/';
const imagePaths = ['recent.png', 'own.png', 'set.png'];
const fixture = await postFixture(process.env.LKJSTR_SMOKE_DIST ?? 'dist');
const errors = [];
let browser;
const trials = [];
try {
  browser = await chromium.launch({
    executablePath:
      process.env.LAVA89_CHROME ??
      `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`,
    args: ['--no-sandbox', '--disable-background-networking'],
  });
  for (const mode of ['immediate', 'intent', 'save-data']) {
    const hits = [];
    const reading = [];
    const pubkey = fixture.pubkey;
    const routes = fixture.caseRoutes(mode, [], [], '', {
      request(socket, sub, filters) {
        const kinds = filters
          .filter((f) => f.authors?.includes(pubkey) && f.kinds?.length === 1)
          .flatMap((f) => f.kinds);
        const emoji = kinds.filter((k) => [7, 10030, 30030].includes(k));
        if (!emoji.length) return false;
        reading.push({ time: Date.now(), kinds: emoji });
        void delay(160).then(() => {
          for (const event of routes.reader.stored)
            if (
              filters.some(
                (f) =>
                  f.kinds?.includes(event.kind) &&
                  f.authors?.includes(event.pubkey) &&
                  (!f['#d'] || event.tags.some(([k, v]) => k === 'd' && f['#d'].includes(v))),
              )
            )
              socket.send(JSON.stringify(['EVENT', sub, event]));
          socket.send(JSON.stringify(['EOSE', sub]));
        });
        return true;
      },
    });
    const event = (kind, tags, content = '') =>
      fixture.sign({ pubkey, kind, created_at: Math.floor(Date.now() / 1000) - 2, content, tags });
    routes.reader.add(await event(3, [['p', pubkey]]));
    routes.reader.add(
      await event(
        7,
        [
          ['e', '7'.repeat(64)],
          ['p', '8'.repeat(64)],
          ['emoji', 'recent_perf', imageHost + imagePaths[0]],
        ],
        ':recent_perf:',
      ),
    );
    routes.reader.add(
      await event(10030, [
        ['emoji', 'own_perf', imageHost + imagePaths[1]],
        ['a', `30030:${pubkey}:latency`],
      ]),
    );
    routes.reader.add(
      await event(30030, [
        ['d', 'latency'],
        ['emoji', 'set_perf', imageHost + imagePaths[2]],
      ]),
    );

    const context = await browser.newContext({
      locale: 'en-US',
      serviceWorkers: 'block',
      viewport: { width: 1440, height: 900 },
    });
    try {
      await context.route('**/*', async (route) => {
        const url = route.request().url();
        if (url.startsWith(`${fixture.base}/`)) return route.continue();
        if (!imagePaths.some((path) => url === imageHost + path)) return route.abort();
        hits.push({ at: Date.now(), path: url.slice(imageHost.length) });
        await delay(320);
        await route.fulfill({
          body: png,
          contentType: 'image/png',
          headers: { 'Cache-Control': 'public, max-age=600' },
        });
      });
      await context.exposeFunction('fixtureSign', fixture.sign);
      await installExtension(context, routes.readerUrl, pubkey, errors);
      await context.addInitScript((mode) => {
        if (location.protocol === 'http:') {
          const put = (key, value) => localStorage.setItem(`lkjstr:${key}`, JSON.stringify(value));
          const tile = (id, kind) => ({ type: 'pane', id, tabs: [kind], active: kind });
          put('migration', 'owner-audit-1');
          put('layout:guest', tile('g', 'global'));
          put('layout:main', tile('p', 'compose'));
        }
        const saveData = mode === 'save-data';
        if (saveData && navigator.connection)
          Object.defineProperty(navigator.connection, 'saveData', { get: () => true });
        let warmQueries = 0;
        const Native = window.SharedWorker;
        window.SharedWorker = new Proxy(Native, {
          construct(target, args, newTarget) {
            const worker = Reflect.construct(target, args, newTarget);
            const post = worker.port.postMessage.bind(worker.port);
            worker.port.postMessage = (message, ...rest) => {
              if (message.t === 'open' && message.query.source === 'emoji-prefetch') warmQueries++;
              return post(message, ...rest);
            };
            return worker;
          },
        });
        document.addEventListener(
          'click',
          (event) => {
            if (!event.target.closest('.compose button:has(.i-smile)')) return;
            const start = performance.now();
            const sample = (window.emojiTiming = {
              at: Date.now(),
              warmQueries,
            });
            const frame = () => {
              const panel = document.querySelector('.epick');
              if (panel?.getBoundingClientRect().width) sample.frame ??= performance.now() - start;
              if (panel?.querySelector('.ecell')) sample.grid ??= performance.now() - start;
              if (panel?.querySelector('.ecats [data-section="cat:0"]'))
                sample.unicode ??= performance.now() - start;
              const urls = new Set();
              for (const img of panel?.querySelectorAll('.egrid img') ?? []) {
                if (!img.src || urls.has(img.src)) continue;
                urls.add(img.src);
                sample.sources ??= {};
                if (sample.sources[img.src] === undefined) {
                  sample.sources[img.src] = null;
                  img.decode().then(
                    () => {
                      sample.sources[img.src] = performance.now() - start;
                    },
                    () => {},
                  );
                }
              }
              if (
                sample.sources &&
                Object.values(sample.sources).filter(Number.isFinite).length === 3
              )
                sample.decoded ??= performance.now() - start;
              if (sample.decoded === undefined && performance.now() - start < 7000)
                requestAnimationFrame(frame);
            };
            requestAnimationFrame(frame);
          },
          true,
        );
      }, mode);
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      await page.goto(fixture.base);
      await page.locator('.view[data-kind="global"] .note').first().waitFor();
      await page.locator('.acct.out').click();
      await page.locator('[data-f="extension"]:visible').click();
      await page.locator('.acct:not(.out)').waitFor();
      const button = page.locator('.compose:visible button:has(.i-smile)');
      await button.waitFor();
      if (mode !== 'immediate') {
        await button.hover();
        await delay(2000);
      }
      for (const temperature of ['cold', 'warm']) {
        await button.click();
        await page.waitForFunction(() => window.emojiTiming?.decoded !== undefined);
        const receipt = await page.evaluate(() => window.emojiTiming);
        const before = hits.filter((hit) => hit.at < receipt.at);
        const requests = reading.filter((read) => read.time < receipt.at);
        trials.push({
          mode,
          temperature,
          ...receipt,
          prefetched: before.map((hit) => hit.path),
          relayBeforeOpen: requests.flatMap((read) => read.kinds),
          imageReadsAfterOpen: hits.length - before.length,
        });
        if (temperature === 'cold') await page.keyboard.press('Escape');
        else {
          await page.locator('.epick .ecell[data-emoji-url$="/set.png"]').first().click();
          assert.match(await page.locator('.compose:visible textarea').inputValue(), /:set_perf:/);
        }
        await page.locator('.epick').waitFor({ state: 'detached' });
      }
    } finally {
      await context.close();
    }
  }
} finally {
  await browser?.close();
  await fixture.close();
  for (const trial of trials) console.log(JSON.stringify(trial));
}
assert.deepEqual(errors, [], 'page errors');
if (!process.argv.includes('--measure')) {
  const cold = (mode) =>
    trials.find((trial) => trial.temperature === 'cold' && trial.mode === mode);
  assert.equal(cold('save-data').prefetched.length, 0);
  assert.equal(cold('save-data').warmQueries, 0);
  assert.ok(cold('intent').decoded < 250, 'intent cell decode exceeds 250 ms');
  assert.equal(cold('intent').warmQueries, 1, 'one shared warm-up per account');
  assert.equal(
    new Set(cold('intent').prefetched).size,
    3,
    'three likely images requested before open',
  );
  assert.equal(cold('intent').imageReadsAfterOpen, 0);
  assert.ok(trials.every((trial) => trial.frame < 180 && trial.grid < 180));
}
console.log('ok emoji latency');
