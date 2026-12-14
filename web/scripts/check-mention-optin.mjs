// Drive the actual composer and the production Worker against a disposable loopback relay.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { schnorr } from '@noble/curves/secp256k1.js';
import { bech32 } from '@scure/base';
import { chromium } from 'playwright-core';
import { WebSocketServer } from 'ws';
import { fakeRelay } from '../../scripts/browser-relay.mjs';
import { captureShots, layout } from './check-mention-optin-look.mjs';
import { choose, wire } from './check-mention-optin-wire.mjs';
import { smokePath } from './smoke-output.ts';
import { installExtension } from './smoke-visitors.mjs';
import { front, seedWishes, view } from './smoke-wish-support.mjs';

const key = (seed) => Buffer.alloc(32, seed);
const pubkey = (seed) => Buffer.from(schnorr.getPublicKey(key(seed))).toString('hex');
const owner = pubkey(1);
const followed = pubkey(2);
const known = pubkey(3);
const now = Math.floor(Date.now() / 1000) - 60;
const sign = (event, seed = event.pubkey === followed ? 2 : 1) => {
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
  [2, 'Ada Followed with an intentionally long display name for truncation'],
  [3, 'Grace Known'],
]) {
  fake.add(fixture(seed, 0, JSON.stringify({ name })));
}
fake.add(fixture(1, 3, '', [['p', followed]]));
const root = fixture(2, 1, 'Followed fixture parent');
fake.add(root);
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
const longName = 'Ada Followed with an intentionally long display name for truncation';
const npub = bech32.encode('npub', bech32.toWords(Buffer.from(followed, 'hex')));
const nprofile = bech32.encode(
  'nprofile',
  bech32.toWords(Buffer.concat([Buffer.from([0, 32]), Buffer.from(followed, 'hex')])),
  1024,
);
const knownNpub = bech32.encode('npub', bech32.toWords(Buffer.from(known, 'hex')));
const errors = [];
const receipts = [];
const shots = process.env.MENTION_OPTIN_REPORT;
const shotsOnly = process.argv.includes('--shots-only');
let browser;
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
  async function open(width, theme = 'light', language = 'en', account = owner) {
    const context = await browser.newContext({
      viewport: { width, height: width === 390 ? 844 : 900 },
      locale: language === 'ja' ? 'ja-JP' : 'en-US',
      hasTouch: width === 390,
      colorScheme: theme,
    });
    await seedWishes(context);
    await context.addInitScript(
      ({ theme, language }) => {
        if (location.protocol !== 'http:') return;
        localStorage.setItem('lkjstr:settings', JSON.stringify({ theme, language }));
      },
      { theme, language },
    );
    await context.route('**/*', (route) =>
      route.request().url().startsWith(base)
        ? route.continue()
        : route.fulfill({ status: 204, body: '' }),
    );
    await context.exposeFunction('fixtureSign', sign);
    await installExtension(context, relayUrl, account, errors);
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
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
    return { context, page };
  }
  const compose = (page) => page.locator(`${view('compose')} textarea`);
  const address = (page) => page.locator(`${view('compose')} .mention-address`);
  const button = (page) => address(page).locator('button').first();
  for (const width of [390, 1440]) {
    if (!shotsOnly) {
      const { context, page } = await open(width);
      try {
        for (const [kind, raw] of [
          ['bare', npub],
          ['uri', `nostr:${npub}`],
          ['profile', nprofile],
          ['profile-uri', `nostr:${nprofile}`],
          ['toggle', npub],
          ['restore-plain', npub],
          ['restore-selected', npub],
          ['duplicate', `${npub} nostr:${npub} ${nprofile}`],
          ['hashtag-emoji', npub],
        ]) {
          const mark = `optin ${width} ${kind}`;
          const content = `${mark} ${raw}${kind === 'hashtag-emoji' ? ' #Topic :party:' : ''}`;
          await front(page, 'compose');
          let field = compose(page);
          await field.fill(content);
          await address(page).filter({ hasText: longName }).first().waitFor();
          await address(page)
            .getByRole('button', { name: 'Mention', exact: true })
            .first()
            .waitFor();
          await layout(address(page).first());
          const selected = ['toggle', 'restore-selected', 'duplicate'].includes(kind);
          if (selected) {
            await button(page).click();
            assert.equal(await field.inputValue(), content);
            await address(page)
              .getByRole('button', { name: 'Don’t mention', exact: true })
              .first()
              .waitFor();
          }
          if (kind.startsWith('restore') || kind === 'hashtag-emoji') {
            if (kind === 'hashtag-emoji') {
              await page.evaluate((text) => {
                const key = Object.keys(localStorage).find(
                  (k) => k.startsWith('lkjstr:view:') && JSON.parse(localStorage[k]).text === text,
                );
                if (!key) throw Error('saved compose state not found');
                const state = JSON.parse(localStorage[key]);
                state.emoji = [{ code: 'party', url: 'https://example.test/party.png' }];
                localStorage[key] = JSON.stringify(state);
              }, content);
            }
            await page.reload();
            await front(page, 'compose');
            field = compose(page);
            await field.waitFor();
            assert.equal(await field.inputValue(), content);
            await button(page)
              .filter({ hasText: selected ? /^Don’t mention$/ : /^Mention$/ })
              .waitFor();
          }
          await wire(
            fake,
            receipts,
            mark,
            field,
            content,
            selected ? [followed] : [],
            kind === 'hashtag-emoji'
              ? [
                  ['t', 'topic'],
                  ['emoji', 'party', 'https://example.test/party.png'],
                ]
              : [],
          );
        }
        for (const kind of ['picker', 'mixed', 'picker-duplicate', 'unmention']) {
          const mark = `optin ${width} ${kind}`;
          await front(page, 'compose');
          const field = compose(page);
          const raw =
            kind === 'mixed'
              ? knownNpub
              : kind === 'picker-duplicate'
                ? npub
                : kind === 'unmention'
                  ? npub
                  : '';
          const initial = `${mark} ${raw}${raw ? ' ' : ''}`;
          await field.fill(initial);
          if (kind === 'picker-duplicate' || kind === 'unmention') {
            await address(page)
              .getByRole('button', { name: 'Mention', exact: true })
              .first()
              .waitFor();
            await button(page).click();
            if (kind === 'unmention') {
              await button(page).click();
              await wire(fake, receipts, mark, field, initial, []);
              continue;
            }
          }
          await field.press('End');
          await choose(page, field);
          await wire(fake, receipts, mark, field, `${initial}nostr:${npub} `, [followed]);
        }
        await front(page, 'global');
        await page
          .locator(`${view('global')} .note`, { hasText: 'Followed fixture parent' })
          .first()
          .locator('.a-reply')
          .click();
        const reply = page.locator(`${view('thread')} .tsay textarea`);
        const mark = `optin ${width} reply`;
        const text = `${mark} ${knownNpub}`;
        await reply.fill(text);
        await wire(fake, receipts, mark, reply, text, [followed], [['e', root.id, '', 'root']]);
      } finally {
        await context.close();
      }
      const { context: receiving, page: reader } = await open(width, 'light', 'en', followed);
      try {
        const plain = `optin ${width} bare`;
        const explicit = `optin ${width} toggle`;
        await front(reader, 'global');
        await reader
          .locator(`${view('global')} .note`, { hasText: plain })
          .first()
          .locator('.text .lnk', { hasText: 'Ada Followed' })
          .first()
          .waitFor();
        await front(reader, 'notifications');
        await reader
          .locator(`${view('notifications')} .note`, { hasText: explicit })
          .first()
          .waitFor();
        assert.equal(
          await reader
            .locator(`${view('notifications')} :is(.note, .notif)`, { hasText: plain })
            .count(),
          0,
        );
        console.log('ok receiver link and notification', width);
      } finally {
        await receiving.close();
      }
    }
    if (shots) await captureShots({ open, width, shots, npub, longName, compose, address, button });
  }
  assert.deepEqual(errors, []);
} finally {
  if (shots && receipts.length) {
    await mkdir(shots, { recursive: true });
    await writeFile(`${shots}/wire.json`, JSON.stringify(receipts, null, 2));
  }
  if (!shotsOnly && receipts.length)
    await writeFile(smokePath('mention-optin-wire.json'), JSON.stringify(receipts, null, 2));
  await browser?.close();
  server.kill();
  for (const socket of ws.clients) socket.terminate();
  ws.close();
  relay.close();
}
