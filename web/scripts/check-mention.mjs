// Drive the actual composer and the production Worker against a disposable loopback relay.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { schnorr } from '@noble/curves/secp256k1.js';
import { bech32 } from '@scure/base';
import { chromium } from 'playwright-core';
import { WebSocketServer } from 'ws';
import { fakeRelay } from '../../scripts/browser-relay.mjs';
import { smokePath } from './smoke-output.ts';
import { installExtension } from './smoke-visitors.mjs';
import { front, seedWishes, view } from './smoke-wish-support.mjs';

const key = (seed) => Buffer.alloc(32, seed);
const pubkey = (seed) => Buffer.from(schnorr.getPublicKey(key(seed))).toString('hex');
const owner = pubkey(1);
const followed = pubkey(2);
const known = pubkey(3);
const now = Math.floor(Date.now() / 1000) - 60;
const sign = (event, seed = 1) => {
  assert.equal(event.pubkey, pubkey(seed));
  const id = createHash('sha256')
    .update(
      JSON.stringify([0, event.pubkey, event.created_at, event.kind, event.tags, event.content]),
    )
    .digest('hex');
  return {
    ...event,
    id,
    sig: Buffer.from(schnorr.sign(Buffer.from(id, 'hex'), key(seed))).toString('hex'),
  };
};
const fixture = (seed, kind, content, tags = []) =>
  sign({ pubkey: pubkey(seed), created_at: now, kind, content, tags }, seed);
const fake = fakeRelay();
for (const [seed, name] of [
  [1, 'Mention Reader'],
  [2, 'Ada Followed'],
  [3, 'Grace Known'],
]) {
  fake.add(fixture(seed, 0, JSON.stringify({ name })));
}
fake.add(fixture(1, 3, '', [['p', followed]]));
fake.add(fixture(2, 1, 'Followed fixture parent'));
fake.add(fixture(3, 1, 'Known fixture parent'));
const relay = createServer((_req, res) => res.writeHead(200).end('{}'));
const ws = new WebSocketServer({ server: relay });
ws.on('connection', (socket) =>
  fake.route({
    send: (text) => socket.send(text),
    onMessage: (fn) => socket.on('message', fn),
    onClose: (fn) => socket.on('close', fn),
  }),
);
relay.listen(0, '127.0.0.1');
await once(relay, 'listening');
const relayUrl = `ws://127.0.0.1:${relay.address().port}`;
const server = spawn(
  process.execPath,
  ['web/scripts/serve.ts', '--port=0', `--test-relay=${relayUrl}`],
  { cwd: new URL('../../', import.meta.url), stdio: ['ignore', 'pipe', 'inherit'] },
);
let browser;
const errors = [];
const prefixOnly = process.argv.includes('--prefix-only');
try {
  const base = await new Promise((resolve, reject) => {
    server.stdout.once('data', (data) => resolve(String(data).trim()));
    server.once('exit', (code) => reject(new Error(`server exited ${code}`)));
  });
  browser = await chromium.launch({
    executablePath:
      process.env.LAVA89_CHROME ??
      `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`,
    args: ['--no-sandbox', '--disable-background-networking'],
  });
  for (const width of [1440, 390]) {
    const context = await browser.newContext({
      viewport: { width, height: width === 390 ? 844 : 900 },
      locale: 'en-US',
      hasTouch: width === 390,
      colorScheme: 'light',
    });
    try {
      await seedWishes(context);
      await context.addInitScript(() => {
        if (location.protocol !== 'http:') return;
        localStorage.setItem('lkjstr:settings', JSON.stringify({ theme: 'light', language: 'en' }));
      });
      await context.route('**/*', (route) =>
        route.request().url().startsWith(base)
          ? route.continue()
          : route.fulfill({ status: 204, body: '' }),
      );
      await context.exposeFunction('fixtureSign', sign);
      await installExtension(context, relayUrl, owner, errors);
      const page = await context.newPage();
      page.setDefaultTimeout(12000);
      await page.goto(base);
      await page.locator('.view[data-kind="global"] .note').first().waitFor();
      await page.locator('.acct.out').click();
      await page.locator('.view[data-kind="login"]:visible [data-f="extension"]').click();
      await page.locator('.acct:not(.out)').waitFor();
      await front(page, 'global');
      await page
        .locator(`${view('global')} .note`, { hasText: 'Grace Known' })
        .first()
        .waitFor();
      await front(page, 'compose');
      const typeAndTake = async (field, name, query, keyboard, mark) => {
        await field.fill(`${mark} `);
        await field.press('End');
        await field.evaluate((area) => {
          const sample = { start: 0, loading: 0, candidate: 0 };
          area.addEventListener(
            'input',
            () => {
              sample.start = performance.now();
            },
            { capture: true, once: true },
          );
          const host = area.parentElement;
          const observer = new MutationObserver(() => {
            if (
              host.querySelector('.mention-menu:not([hidden]) .mention-quiet')?.textContent ===
                'Loading…' &&
              !sample.loading
            )
              sample.loading = performance.now();
            if (
              host.querySelector('.mention-menu:not([hidden]) [role="option"]') &&
              !sample.candidate
            ) {
              sample.candidate = performance.now();
              observer.disconnect();
            }
          });
          observer.observe(host, { childList: true, subtree: true, attributes: true });
          window.mentionSample = sample;
        });
        await field.pressSequentially('@', { delay: 20 });
        const menu = page.locator('.mention-menu:not([hidden])');
        await menu.locator('[role="option"]', { hasText: 'Ada Followed' }).first().waitFor();
        const sample = await page.evaluate(() => window.mentionSample);
        assert.ok(sample.loading >= sample.start && sample.loading - sample.start < 150);
        assert.ok(sample.candidate >= sample.loading);
        console.log(
          `real mention timing ${mark}: loading=${(sample.loading - sample.start).toFixed(1)}ms candidate=${(sample.candidate - sample.start).toFixed(1)}ms`,
        );
        await field.pressSequentially(query, { delay: 40 });
        const option = menu.locator('[role="option"]', { hasText: name });
        await option.waitFor();
        assert.ok((await menu.locator('[role="option"]').count()) <= 6);
        if (process.env.MENTION_SHOTS && mark.startsWith('post')) {
          await mkdir(smokePath('mentions'), { recursive: true });
          await page.screenshot({ path: smokePath(`mentions/open-${width}.png`) });
        }
        if (keyboard) await field.press('Enter');
        else if (width === 390) await option.tap();
        else await option.click();
        assert.equal(await field.inputValue(), `${mark} @${name} `);
        assert.equal(
          await field
            .locator('xpath=ancestor::*[contains(@class,"compose")][1]')
            .locator('.mention-preview .mchip .clip')
            .innerText(),
          `@${name}`,
        );
      };
      const published = async (mark, target, reply) => {
        const npub = bech32.encode('npub', bech32.toWords(Buffer.from(target, 'hex')));
        for (let i = 0; i < 200 && !fake.published.some((e) => e.content.startsWith(mark)); i++)
          await new Promise((resolve) => setTimeout(resolve, 50));
        const event = fake.published.find((e) => e.content.startsWith(mark));
        assert.ok(event, `no event published for ${mark}`);
        assert.equal(event.content.trim(), `${mark} nostr:${npub}`);
        assert.ok(
          event.tags.some((t) => t[0] === 'p' && t[1] === target),
          'mention p tag absent',
        );
        assert.equal(
          event.tags.some((t) => t[0] === 'e'),
          reply,
        );
        return event;
      };
      const rendered = async (scope, mark, name, width, post) => {
        const note = page.locator(`${scope} .note:not(.home-draft)`, { hasText: mark }).first();
        await note.waitFor();
        const link = note.locator('.content > .text .lnk', { hasText: `@${name}` });
        await link.waitFor();
        if (process.env.MENTION_SHOTS && post)
          await page.screenshot({ path: smokePath(`mentions/sent-${width}.png`) });
        await link.click();
        await page.locator(`${view('profile')} .profile`, { hasText: name }).waitFor();
      };
      const postMark = `post mention ${width}`;
      const field = page.locator(`${view('compose')} textarea`);
      await typeAndTake(
        field,
        'Ada Followed',
        prefixOnly ? 'ada' : 'followed',
        width === 1440,
        postMark,
      );
      await field.press('Control+Enter');
      await published(postMark, followed, false);
      await front(page, 'home');
      await rendered(view('home'), postMark, 'Ada Followed', width, true);
      await front(page, 'global');
      await page
        .locator(`${view('global')} .note:not(:has(.ref-acts))`, {
          hasText: 'Followed fixture parent',
        })
        .first()
        .locator('.a-reply')
        .click();
      const replyField = page.locator(`${view('thread')} .tsay textarea`);
      const replyMark = `reply mention ${width}`;
      await typeAndTake(
        replyField,
        'Grace Known',
        prefixOnly ? 'grace' : 'known',
        width === 390,
        replyMark,
      );
      await replyField.press('Control+Enter');
      await published(replyMark, known, true);
      await rendered(view('thread'), replyMark, 'Grace Known', width, false);
      console.log(`ok real mention ${width}`);
    } finally {
      await context.close();
    }
  }
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  server.kill();
  for (const socket of ws.clients) socket.terminate();
  ws.close();
  relay.close();
}
