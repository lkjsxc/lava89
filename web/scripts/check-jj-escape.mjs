// Real Worker + loopback relay; all typing below is native unless the IME boundary is explicitly marked.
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
import {
  clear,
  editableCases,
  editCases,
  expectExit,
  expectField,
  select,
  undoEarlier,
  value,
} from './jj-escape-cases.mjs';

const root = resolve(import.meta.dirname, '../..');
const tmp = mkdtempSync('/tmp/l89-jj-');
const shots = process.env.LAVA89_JJ_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const key = new Uint8Array(32).fill(2);
const pubkey = Buffer.from(schnorr.getPublicKey(key)).toString('hex');
const relay = fakeRelay();
for (let i = 0; i < 3; i++) {
  const content = `keyboard fixture ${i}`;
  const created_at = Math.floor(Date.now() / 1000) - i;
  const tags = [];
  const id = createHash('sha256')
    .update(JSON.stringify([0, pubkey, created_at, 1, tags, content]))
    .digest('hex');
  relay.add({
    id,
    pubkey,
    kind: 1,
    content,
    tags,
    created_at,
    sig: Buffer.from(schnorr.sign(Buffer.from(id, 'hex'), key)).toString('hex'),
  });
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
const view = (page, kind) => page.locator(`.view[data-kind="${kind}"]:visible`);
const tab = (page, kind) => page.locator(`.tab[data-view="${kind}"]`).first();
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
  async function setup(browser, width, theme) {
    const ctx = await browser.newContext({
      viewport: { width, height: width < 500 ? 844 : 900 },
      locale: 'en-US',
      colorScheme: theme,
      serviceWorkers: 'block',
    });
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
          tabs: ['global', 'settings', 'compose'],
          active: 'global',
        };
        for (const id of ['guest', 'main'])
          if (!localStorage.getItem(`lkjstr:layout:${id}`))
            localStorage.setItem(`lkjstr:layout:${id}`, JSON.stringify(tile));
        if (!localStorage.getItem('lkjstr:migration'))
          localStorage.setItem('lkjstr:migration', JSON.stringify('owner-audit-1'));
        globalThis.nostr = {
          getPublicKey: async () => account,
          signEvent: async () => {
            throw new Error('Unexpected publish');
          },
        };
      },
      { relayUrl, account: pubkey },
    );
    await ctx.route('**/*', (route) =>
      new URL(route.request().url()).origin === base ? route.continue() : route.abort(),
    );
    const page = await ctx.newPage();
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    await page.goto(base);
    return { ctx, page, errors };
  }

  async function composer(page) {
    await page.locator('.acct.out').click();
    await view(page, 'account').locator('[data-f="extension"]').click();
    await page.locator('.acct:not(.out)').waitFor();
    await tab(page, 'compose').click();
    const area = view(page, 'compose').locator('textarea.ctext');
    await area.waitFor();
    await area.focus();
    return area;
  }
  async function setting(page) {
    await tab(page, 'settings').click();
    const search = view(page, 'settings').locator('.ssearch input');
    await search.fill('jjEscape');
    const row = view(page, 'settings').locator('[data-entry=jjEscape]');
    await row.waitFor();
    return { search, row, box: row.locator('input[type=checkbox]') };
  }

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
      const scenarios =
        name === 'chromium' && shots
          ? [
              [1440, 'light'],
              [390, 'light'],
              [390, 'dark'],
              [1440, 'dark'],
            ]
          : [[1440, 'light']];
      for (const [width, theme] of scenarios) {
        const { ctx, page, errors } = await setup(browser, width, theme);
        try {
          const { search, row, box } = await setting(page);
          assert.equal(await box.isChecked(), false, 'default off');
          assert.match(await row.innerText(), /Keyboard:\s*jj leaves a text field/);
          if (shots && name === 'chromium')
            await page.screenshot({ path: join(shots, `${width}-${theme}-off.png`) });
          await search.fill('');
          await search.focus();
          await page.keyboard.type('jj');
          await expectField(search, 'jj');
          await search.fill('jjEscape');
          await box.click();
          assert.equal(await box.isChecked(), true);
          if (shots && name === 'chromium')
            await page.screenshot({ path: join(shots, `${width}-${theme}-on.png`) });
          await page.reload();
          const enabled = await setting(page);
          assert.equal(await enabled.box.isChecked(), true);
          if (width !== 1440 || theme !== 'light') continue;
          await enabled.search.fill('seed');
          await clear(enabled.search);
          await page.keyboard.type('keyboard');
          await page.keyboard.type('jj');
          await expectExit(enabled.search, 'keyboard');
          await enabled.search.focus();
          await page.keyboard.press('Control+z');
          if ((await value(enabled.search)) !== 'seed')
            await undoEarlier(enabled.search, 'keyboard', 'input native undo');
          console.log(name, 'search native undo:', JSON.stringify(await value(enabled.search)));
          await editableCases(page, view(page, 'settings'), name);
          const area = await composer(page);
          await editCases(page, area, name, ctx);
          await tab(page, 'settings').click();
          const settings = await setting(page);
          await settings.box.click();
          await tab(page, 'compose').click();
          assert.equal(await value(area), 'keep');
          await area.focus();
          await select(area, 4);
          await page.keyboard.type('jj');
          await expectField(area, 'keepjj');
          await tab(page, 'settings').click();
          await setting(page);
          await settings.box.click();
          await tab(page, 'compose').click();
          await area.focus();
          await select(area, 6);
          await page.keyboard.type('jj');
          await expectExit(area, 'keepjj');
          await page.reload();
          await tab(page, 'compose').click();
          assert.equal(await value(area), 'keepjj', 'draft survived reload');
          await tab(page, 'global').click();
          const notes = view(page, 'global').locator('.list > .note');
          await notes.nth(1).waitFor();
          await view(page, 'global').focus();
          await page.keyboard.press('j');
          const first = await view(page, 'global').locator('.sel').getAttribute('data-key');
          await page.keyboard.press('j');
          assert.notEqual(
            await view(page, 'global').locator('.sel').getAttribute('data-key'),
            first,
            'outside jj still navigates twice',
          );
          await page.keyboard.press('g');
          await page.keyboard.press('h');
          await view(page, 'home').waitFor();
          await page.keyboard.press('?');
          const docs = view(page, 'docs');
          await docs.locator('.keys').getByText('J J', { exact: true }).waitFor();
          assert.match(
            await docs.innerText(),
            /\(when turned on in Settings\): leave the text field/,
          );
          assert.deepEqual(errors, []);
          console.log(
            'ok jj escape',
            name,
            'real composer, search, plain contenteditable, editing boundaries, persistence, navigation',
          );
        } finally {
          await ctx.close();
        }
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  server?.kill();
  for (const socket of ws.clients) socket.terminate();
  ws.close();
  http.close();
  rmSync(tmp, { recursive: true, force: true });
}
