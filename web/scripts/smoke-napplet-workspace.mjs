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
import { bech32 } from '@scure/base';
import { chromium } from 'playwright-core';
import { WebSocketServer } from 'ws';
import { fakeRelay } from '../../scripts/browser-relay.mjs';
import { signed } from '../../scripts/nostr/test-fixture.mjs';
import { seedLayouts } from './smoke-seed.mjs';
import { installExtension } from './smoke-visitors.mjs';

const repository = resolve(import.meta.dirname, '../..');
const samples = JSON.parse(readFileSync(join(repository, 'napplets/manifests.json'), 'utf8'));
const tempRoot = join(repository, 'tmp');
mkdirSync(tempRoot, { recursive: true });
const temp = mkdtempSync(join(tempRoot, 'napplet-workspace-'));
const artifact = `<!doctype html><body><p id="state">Loading</p><button id="post">Post fixture</button><script>
const state = document.getElementById('state');
const start = async () => {
  const rows = await napplet.relay.query({ kinds:[1], '#t':['napplet-fixture'], limit:20 });
  await napplet.storage.setItem('proof', rows[0]?.event.content ?? 'missing');
  state.textContent = await napplet.storage.getItem('proof');
};
void start();
document.getElementById('post').onclick = async () => {
  const event = await napplet.relay.publish({kind:1,content:'Confirmed fixture publication',tags:[]});
  state.textContent = event?.id ? 'Confirmed ' + event.id : 'Missing signed event';
};
</script></body>`;
const digest = createHash('sha256').update(artifact).digest('hex');
const now = Math.floor(Date.now() / 1000);
const actor = signed('Published fixture read', '', now, {
  tags: [
    ['t', 'napplet-fixture'],
    ['t', 'nostr'],
    ['t', 'japan'],
    ['t', 'rust'],
  ],
});
const manifest = signed('Read, store and post fixture', '', now, {
  kind: 35129,
  tags: [
    ['d', 'fixture'],
    ['title', 'Workspace fixture'],
    ['x', digest],
    ['server', 'https://blossom.fixture.example'],
  ],
});
const nevent = (id) =>
  bech32.encode(
    'nevent',
    bech32.toWords(Buffer.concat([Buffer.from([0, 32]), Buffer.from(id, 'hex')])),
    5000,
  );
const fixtureRef = nevent(manifest.id);
const lava = samples['lava-lamp'].event;
const lavaHash = lava.tags.find(([key]) => key === 'x')[1];
const errors = [];
const capture = process.env.LKJSTR_NAPPLET_CAPTURES;
let browser, server;
const relay = fakeRelay();
for (const event of [
  actor,
  manifest,
  lava,
  signed(JSON.stringify({ name: 'Fixture author' }), '', now, { kind: 0, tags: [] }),
])
  relay.add(event);
const http = createServer((_request, response) => response.writeHead(404).end());
const sockets = new WebSocketServer({ server: http });
sockets.on('connection', (socket) =>
  relay.route({
    send: (text) => socket.send(text),
    onMessage: (fn) => socket.on('message', fn),
    onClose: (fn) => socket.on('close', fn),
  }),
);
try {
  cpSync(process.env.LKJSTR_SMOKE_DIST ?? join(repository, 'dist'), temp, { recursive: true });
  writeFileSync(join(temp, `fixture-${digest}.txt`), artifact);
  cpSync(join(repository, 'napplets/lava-lamp.html'), join(temp, `fixture-${lavaHash}.txt`));
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  const relayUrl = `ws://127.0.0.1:${http.address().port}`;
  const hook = `const artifactFetch = self.fetch.bind(self); self.fetch = (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input.url ?? input, location);
    if (url.pathname === '/${digest}' || url.pathname === '/${lavaHash}')
      return artifactFetch(new Request(location.origin + '/fixture-' + url.pathname.slice(1) + '.txt', input));
    return artifactFetch(input, init);
  };
  const FixtureSocket = WebSocket;
  self.WebSocket = class extends FixtureSocket {
    constructor(url, protocols) {
      if (new URL(url).origin !== '${relayUrl}') throw new Error('Public relay blocked');
      super(url, protocols);
    }
  };`;
  for (const name of readdirSync(temp).filter((name) =>
    /^engine-(shared|worker)-[a-f0-9]{16}\.js$/.test(name),
  )) {
    const path = join(temp, name);
    const source = readFileSync(path, 'utf8');
    rmSync(path);
    writeFileSync(path, `${hook}\n${source}`);
  }
  server = spawn(
    process.execPath,
    ['scripts/serve.ts', `--dist=${temp}`, '--port=0', `--test-relay=${relayUrl}`],
    { cwd: join(repository, 'web') },
  );
  const [printed] = await once(server.stdout, 'data');
  const base = String(printed).trim();
  browser = await chromium.launch({
    executablePath: process.env.LKJSTR_CHROME,
    args: ['--no-sandbox', '--disable-background-networking', '--ignore-certificate-errors'],
  });

  async function context(width, colorScheme) {
    const ctx = await browser.newContext({
      viewport: { width, height: width < 500 ? 844 : 900 },
      locale: 'en-US',
      colorScheme,
      serviceWorkers: 'block',
    });
    await seedLayouts(ctx);
    await ctx.addInitScript(() => {
      if (location.protocol === 'http:')
        Object.defineProperty(globalThis, 'SharedWorker', { value: undefined });
    });
    await ctx.exposeFunction('fixtureSign', (event) =>
      signed(event.content, '', event.created_at, { kind: event.kind, tags: event.tags }),
    );
    await installExtension(ctx, relayUrl, actor.pubkey, errors);
    await ctx.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.host === new URL(relayUrl).host) return route.continue();
      return url.origin === base ? route.continue() : route.abort();
    });
    return ctx;
  }

  const ctx = await context(1440, 'light');
  const page = await ctx.newPage();
  const child = (page) =>
    page
      .frameLocator('iframe.napplet-frame:visible')
      .frameLocator('iframe[sandbox="allow-scripts"]');
  async function signIn(page) {
    await page.goto(base);
    await page.locator('.acct.out').click();
    await page.locator('.view[data-kind="account"]:visible [data-f="extension"]').click();
    await page.locator('.acct:not(.out)').waitFor();
  }
  await signIn(page);
  await page.locator('.pane.cur .strip').getByTitle('New tab', { exact: true }).click();
  const launcher = page.locator('.launcher:visible');
  await launcher.getByRole('heading', { name: 'Napplets' }).waitFor();
  await launcher.getByRole('button', { name: /^Clock/ }).waitFor();
  await launcher.getByPlaceholder('Paste a napplet address or link').fill(fixtureRef);
  await launcher.getByRole('button', { name: 'Open napplet', exact: true }).click();
  const frame = child(page);
  await frame.getByText('Published fixture read', { exact: true }).waitFor({ timeout: 10000 });
  const old = relay.published.length;
  await frame.getByRole('button', { name: 'Post fixture' }).click();
  const prompt = page.locator('dialog[open]');
  await prompt.getByText('Publish from Workspace fixture?').waitFor();
  await prompt.getByText('Confirmed fixture publication').waitFor();
  assert.equal(relay.published.length, old);
  await prompt.getByRole('button', { name: 'Publish', exact: true }).click();
  await frame
    .locator('#state')
    .filter({ hasText: /^Confirmed [a-f0-9]{64}$/ })
    .waitFor();
  assert.equal(relay.published.length, old + 1);
  assert.equal(relay.published.at(-1).content, 'Confirmed fixture publication');
  await ctx.close();
  if (capture) mkdirSync(capture, { recursive: true });
  const selected = [
    ['clock', 390],
    ['clock', 900],
    ['clock', 1440],
    ['daily-note', 390],
    ['daily-note', 1440],
    ['tag-board', 390],
    ['tag-board', 1440],
    ['lava-lamp', 390],
    ['lava-lamp', 1440],
  ];
  for (const [id, width] of selected) {
    for (const theme of capture ? ['light', 'dark'] : ['light']) {
      const ctx = await context(width, theme);
      const page = await ctx.newPage();
      if (id === 'daily-note') await signIn(page);
      await page.goto(`${base}/open/${samples[id].reference}`);
      const childFrame = child(page);
      if (id === 'clock') {
        await childFrame
          .locator('#time')
          .filter({ hasText: /^\d\d:\d\d$/ })
          .waitFor();
        const time = await childFrame.locator('#time').evaluate((node) => {
          const { left, right, top, bottom } = node.getBoundingClientRect();
          return { left, right, top, bottom, width: innerWidth, height: innerHeight };
        });
        assert.ok(
          time.left > 8 &&
            time.right < time.width - 8 &&
            time.top > 8 &&
            time.bottom < time.height - 8,
        );
      } else if (id === 'daily-note')
        await childFrame.getByText(/^Your notes today: [1-9]\d* or more$/).waitFor();
      else if (id === 'tag-board') {
        await childFrame.getByText('Published fixture read').first().waitFor();
        await childFrame.getByRole('button', { name: 'Fixture author' }).first().waitFor();
      } else {
        await childFrame.locator('canvas').evaluate(async (canvas) => {
          const context = canvas.getContext('2d');
          for (let tick = 0; tick < 120; tick++) {
            await new Promise((resolve) => requestAnimationFrame(resolve));
            const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
            if (data[3] === 255 && data.some((value, index) => value !== data[index % 4])) return;
          }
          throw new Error('Lava lamp has not painted its field');
        });
      }
      if (capture) await page.screenshot({ path: join(capture, `${id}-${width}-${theme}.png`) });
      if (id === 'tag-board' && width === 1440 && theme === 'light') {
        await childFrame.getByRole('button', { name: 'Published fixture read' }).first().click();
        await page.locator('.view[data-kind="thread"]:visible').getByText(actor.content).waitFor();
      }
      await ctx.close();
    }
  }
  const legacy = await context(390, 'light');
  const previous = await legacy.newPage();
  await previous.route(`${base}/legacy-state`, (route) => route.fulfill({ body: '' }));
  await previous.goto(`${base}/legacy-state`);
  await previous.evaluate(async () => {
    const tab = 'applet~2';
    const tile = { type: 'pane', id: 'g', tabs: [tab], active: tab };
    localStorage.setItem('lkjstr:layout:guest', JSON.stringify(tile));
    localStorage.setItem(`lkjstr:view:guest1:${tab}`, JSON.stringify({ id: 'tag-board' }));
    await new Promise((resolve, reject) => {
      const opening = indexedDB.open('lkjstr-applets', 1);
      opening.onupgradeneeded = () => {
        opening.result.createObjectStore('executables', { keyPath: 'id' });
        opening.result.createObjectStore('values');
      };
      opening.onsuccess = () => {
        const db = opening.result;
        const tx = db.transaction('values', 'readwrite');
        tx.objectStore('values').put({ tags: ['rust', 'nostr', 'japan'] }, 'tag-board');
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onabort = () => {
          db.close();
          reject(tx.error);
        };
      };
      opening.onerror = () => reject(opening.error);
    });
  });
  await previous.goto(base);
  await child(previous).getByRole('button', { name: '#rust', exact: true }).waitFor();
  assert.equal(await child(previous).getByRole('textbox').first().inputValue(), 'rust');
  await legacy.close();
  assert.deepEqual(errors, []);
  console.log('ok napplet workspace');
} finally {
  await browser?.close();
  server?.kill();
  for (const socket of sockets.clients) socket.terminate();
  sockets.close();
  http.close();
  rmSync(temp, { recursive: true, force: true });
}
