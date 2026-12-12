// Loopback-only real Worker sound checks. Count actual AudioBufferSource starts, not requested sounds.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { schnorr } from '@noble/curves/secp256k1.js';
import { chromium, webkit } from 'playwright-core';
import { WebSocketServer } from 'ws';
import { fakeRelay } from '../../scripts/browser-relay.mjs';
import { VOICES } from '../src/shared/sound-voices.ts';
import { checkShupo } from './check-shupo.mjs';
import { extraSounds } from './check-sounds-extra.mjs';
import { installSoundProbe, soundProbe } from './sounds-audio-hook.mjs';

const root = resolve(import.meta.dirname, '../..');
const tmp = mkdtempSync('/tmp/lava-sounds-');
const shots = process.env.LAVA89_SOUND_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const secret = new Uint8Array(32).fill(1);
const other = new Uint8Array(32).fill(2);
const pub = (key) => Buffer.from(schnorr.getPublicKey(key)).toString('hex');
function sign(key, { kind, content, tags, created_at }) {
  const pubkey = pub(key);
  const id = createHash('sha256')
    .update(JSON.stringify([0, pubkey, created_at, kind, tags, content]))
    .digest('hex');
  return {
    id,
    pubkey,
    kind,
    content,
    tags,
    created_at,
    sig: Buffer.from(schnorr.sign(Buffer.from(id, 'hex'), key)).toString('hex'),
  };
}
let serial = 0;
const relay = fakeRelay();
function note(label, tags = [], key = other, age = 0) {
  const content = `sound fixture ${label} ${++serial}`;
  relay.add(sign(key, { kind: 1, content, tags, created_at: Math.floor(Date.now() / 1000) - age }));
  return content;
}
const http = createServer((_, res) => {
  res.setHeader('Content-Type', 'application/nostr+json');
  res.end(JSON.stringify({ limitation: { max_limit: 200 } }));
});
const ws = new WebSocketServer({ server: http });
ws.on('connection', (socket) =>
  relay.route({
    send: (value) => socket.send(value),
    onMessage: (listen) => socket.on('message', listen),
    onClose: (listen) => socket.on('close', listen),
  }),
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let server;
try {
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  const relayUrl = `ws://127.0.0.1:${http.address().port}`;
  cpSync(resolve(root, 'dist'), tmp, { recursive: true });
  for (const name of readdirSync(tmp).filter((n) =>
    /^engine-(shared|worker)-[a-f0-9]{16}\.js$/.test(n),
  )) {
    const file = join(tmp, name);
    const src = readFileSync(file, 'utf8');
    rmSync(file);
    writeFileSync(
      file,
      `const NativeSocket = WebSocket; self.WebSocket = class extends NativeSocket { constructor(url, protocols) { if(new URL(url).origin !== '${relayUrl}') throw new Error('Public relay blocked'); super(url, protocols); } };\n${src}`,
    );
  }
  server = spawn(
    process.execPath,
    ['scripts/serve.ts', `--dist=${tmp}`, '--port=0', `--test-relay=${relayUrl}`],
    { cwd: join(root, 'web') },
  );
  const [printed] = await once(server.stdout, 'data');
  const base = String(printed).trim();
  const history = note('history', [], other, 60);
  const errors = [];
  async function setup(browser, width, theme, captureSamples = false) {
    const ctx = await browser.newContext({
      viewport: { width, height: width < 500 ? 844 : 900 },
      locale: 'en-US',
      colorScheme: theme,
      serviceWorkers: 'block',
    });
    await ctx.exposeFunction('fixtureSign', (event) => sign(secret, event));
    await ctx.addInitScript(
      ({ relayUrl, account }) => {
        if (location.protocol !== 'http:') return;
        Object.defineProperty(globalThis, 'SharedWorker', { value: undefined });
        const relays = [{ url: relayUrl, read: true, write: true, search: true }];
        for (const id of ['', account])
          if (!localStorage.getItem(`lkjstr:relays:${id}`))
            localStorage.setItem(`lkjstr:relays:${id}`, JSON.stringify(relays));
        const tile = {
          type: 'pane',
          id: 'g',
          tabs: ['global', 'settings', 'notifications', 'compose'],
          active: 'global',
        };
        for (const id of ['guest', 'main'])
          if (!localStorage.getItem(`lkjstr:layout:${id}`))
            localStorage.setItem(`lkjstr:layout:${id}`, JSON.stringify(tile));
        if (!localStorage.getItem('lkjstr:migration'))
          localStorage.setItem('lkjstr:migration', JSON.stringify('owner-audit-1'));
        globalThis.nostr = {
          getPublicKey: async () => account,
          signEvent: (event) => globalThis.fixtureSign(event),
        };
      },
      { relayUrl, account: pub(secret) },
    );
    await ctx.addInitScript(installSoundProbe, soundProbe(captureSamples));
    await ctx.route('**/*', (route) =>
      new URL(route.request().url()).origin === base ? route.continue() : route.abort(),
    );
    const page = await ctx.newPage();
    page.on('pageerror', (err) => errors.push(String(err)));
    await page.goto(base);
    return { ctx, page };
  }
  const tab = (page, kind) => page.locator(`.tab[data-view="${kind}"]`).first();
  const view = (page, kind) => page.locator(`.view[data-kind="${kind}"]:visible`);
  const plays = (page) => page.evaluate(() => globalThis.soundStarts);
  const reset = (page) =>
    page.evaluate(() => {
      globalThis.soundStarts.length = 0;
    });
  async function waitCount(page, n, timeout = 7000) {
    await page.waitForFunction((n) => globalThis.soundStarts.length >= n, n, { timeout });
  }
  async function settings(page) {
    await tab(page, 'settings').click();
    const v = view(page, 'settings');
    await v.locator('input[type=search]').fill('Sounds');
    return v;
  }
  const checks = {
    settings,
    tab,
    view,
    plays,
    reset,
    waitCount,
    sleep,
    note,
    account: pub(secret),
    relay,
  };
  for (const [name, engine] of [
    ['chromium', chromium],
    ['webkit', webkit],
  ]) {
    const browser = await engine.launch(
      name === 'chromium'
        ? {
            executablePath: process.env.LAVA89_CHROME,
            args: ['--no-sandbox', '--disable-background-networking'],
          }
        : {},
    );
    try {
      const { ctx, page } = await setup(browser, 390, 'light', true);
      try {
        await checkShupo({ ...checks, name, page });
      } finally {
        await ctx.close();
      }
      if (process.argv.includes('--shupo-only')) continue;
      for (const [width, theme] of [
        [390, 'light'],
        [390, 'dark'],
        [1440, 'light'],
      ]) {
        const { ctx, page } = await setup(browser, width, theme);
        try {
          const v = await settings(page);
          const master = v.locator('[data-entry=soundOn] input');
          await master.waitFor();
          assert.equal(await master.isChecked(), false);
          if (shots && name === 'chromium')
            await page.screenshot({ path: join(shots, `${width}-${theme}-off.png`) });
          await master.click();
          const stored = await page.evaluate(() =>
            JSON.parse(localStorage.getItem('lkjstr:settings') ?? '{}'),
          );
          assert.deepEqual(
            Object.keys(stored).filter((k) => k.startsWith('sound')),
            ['soundOn'],
          );
          const modified = v.locator('.scount button');
          assert.match(await modified.textContent(), /^1 modified$/);
          await page.waitForFunction(
            (count) => globalThis.soundDecoded === count,
            Object.keys(VOICES).length,
          );
          if (shots && name === 'chromium')
            await page.screenshot({ path: join(shots, `${width}-${theme}-on.png`) });
          if (theme === 'dark') continue;
          assert.deepEqual(await plays(page), []);
          await v.getByRole('button', { name: 'New post', exact: true }).click();
          await waitCount(page, 1);
          const preview = (await plays(page))[0];
          assert.equal(preview.kind, 'bubble');
          assert.equal(preview.gain, 0.25);
          assert.ok(preview.rate >= 0.96 - 1e-6 && preview.rate <= 1.04 + 1e-6);
          console.log(
            name,
            width,
            theme,
            'synthesis',
            await page.evaluate(() => ({
              ms: globalThis.soundGenerationMs,
              bytes: globalThis.soundBytes,
              rate: globalThis.soundRate,
            })),
          );
          await sleep(2100);
          await reset(page);
          const slider = v.locator('input[type=range]');
          await slider.focus();
          await slider.press('ArrowRight');
          await waitCount(page, 1);
          assert.equal((await plays(page))[0].kind, 'pop');
          assert.ok(Math.abs((await plays(page))[0].gain - 0.3) < 0.00001);
          await page.reload();
          await v.locator('[data-entry=soundOn] input').waitFor();
          assert.equal(await master.isChecked(), true);
          assert.equal(await slider.inputValue(), '30');
          assert.deepEqual(await plays(page), []);
          await page.locator('.acct.out').click();
          await view(page, 'account').locator('[data-f="extension"]').click();
          await page.locator('.acct:not(.out)').waitFor();
          await tab(page, 'global').click();
          await view(page, 'global')
            .getByText(history, { exact: true })
            .first()
            .waitFor({ timeout: 20000 });
          await sleep(1400);
          assert.deepEqual(await plays(page), []);
          const live = note('live');
          await view(page, 'global')
            .getByText(live, { exact: true })
            .first()
            .waitFor({ timeout: 20000 });
          await waitCount(page, 1);
          assert.equal((await plays(page))[0].kind, 'bubble');
          await sleep(2100);
          await reset(page);
          for (let i = 0; i < 10; i++) note('burst');
          await waitCount(page, 1);
          await sleep(600);
          assert.equal((await plays(page)).length, 1);
          assert.equal((await plays(page))[0].kind, 'bubble');
          await sleep(2100);
          await reset(page);
          await tab(page, 'settings').click();
          note('unfocused');
          await sleep(1300);
          assert.deepEqual(await plays(page), []);
          note('mention', [['p', pub(secret)]]);
          await waitCount(page, 1);
          assert.equal((await plays(page))[0].kind, 'pop');
          if (width === 390) await extraSounds({ ...checks, page, ctx });
          console.log(
            name,
            width,
            theme,
            'history=0 live=1 bubble burst=1 bubble unfocused=0 mention=1 pop defaultGain=.25 sliderGain=.3 persisted=true',
          );
        } finally {
          await ctx.close();
        }
      }
    } finally {
      await browser.close();
    }
  }
  assert.deepEqual(errors, []);
} finally {
  if (server) server.kill();
  for (const socket of ws.clients) socket.terminate();
  ws.close();
  http.close();
  rmSync(tmp, { recursive: true, force: true });
}
