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
import { checkLinkedFeeds, linkedFeedFixture, waitForLinkedFeed } from './smoke-linked-feed.mjs';
import { checkNappletSamples } from './smoke-napplet-captures.mjs';
import { checkNappletMoves } from './smoke-napplet-moves.mjs';
import {
  checkNappletRetention,
  retentionArtifact,
  retentionTag,
} from './smoke-napplet-retention.mjs';
import { seedLayouts } from './smoke-seed.mjs';
import { installExtension } from './smoke-visitors.mjs';

const repository = resolve(import.meta.dirname, '../..');
const samples = JSON.parse(readFileSync(join(repository, 'napplets/manifests.json'), 'utf8'));
const tempRoot = join(repository, 'tmp');
mkdirSync(tempRoot, { recursive: true });
const temp = mkdtempSync(join(tempRoot, 'napplet-workspace-'));
const now = Math.floor(Date.now() / 1000);
const actor = signed('Published fixture read', '', now, {
  tags: [
    ['t', 'napplet-fixture'],
    ['t', 'nostr'],
    ['t', 'japan'],
    ['t', 'rust'],
  ],
});
const linkedFeed = linkedFeedFixture(now);
const artifact = `<!doctype html><body><p id="state">Loading</p><button id="post">Post fixture</button>
<button id="feed">Open fixture feed</button><script>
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
document.getElementById('feed').onclick = () =>
  napplet.intent.open('napplet:feed/open', { payload: { address: ${JSON.stringify(linkedFeed.ref)} } });
</script></body>`;
const digest = createHash('sha256').update(artifact).digest('hex');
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
const retentionHash = createHash('sha256').update(retentionArtifact).digest('hex');
const retentionManifest = signed('Retention state probe', '', now, {
  kind: 35129,
  tags: [
    ['d', 'retention-fixture'],
    ['title', 'Retention fixture'],
    ['x', retentionHash],
    ['server', 'https://blossom.fixture.example'],
  ],
});
const retentionRef = nevent(retentionManifest.id);
const otherRetention = Array.from({ length: 3 }, (_, i) =>
  signed('Retention state probe', '', now, {
    kind: 35129,
    tags: [['d', `retention-other-${i}`], ...retentionManifest.tags.slice(1)],
  }),
);
const wire = [];
const lava = samples['lava-lamp'].event;
const lavaHash = lava.tags.find(([key]) => key === 'x')[1];
const errors = [];
const capture = process.env.LAVA89_NAPPLET_CAPTURES;
let browser, server;
let unansweredToday;
const relay = fakeRelay({
  request: (socket, sub, filters) => {
    // Keep the probe REQ live until the host closes it; an immediate EOSE
    // can let the scheduler finish the wire read before a hide is exercised.
    if (filters.some((filter) => filter['#t']?.includes(retentionTag))) {
      for (const event of relay.stored)
        if (event.tags.some(([key, value]) => key === 't' && value === retentionTag))
          socket.send(JSON.stringify(['EVENT', sub, event]));
      return true;
    }
    if (!unansweredToday) return false;
    const today = filters.some(
      ({ kinds, authors, since }) =>
        kinds?.length === 1 && kinds[0] === 1 && authors?.includes(actor.pubkey) && since,
    );
    if (today) unansweredToday();
    return !!today;
  },
});
for (const event of [
  actor,
  linkedFeed.event,
  manifest,
  retentionManifest,
  ...otherRetention,
  lava,
  signed(JSON.stringify({ name: 'Fixture author' }), '', now, { kind: 0, tags: [] }),
])
  relay.add(event);
const http = createServer((_request, response) => response.writeHead(404).end());
const sockets = new WebSocketServer({ server: http });
sockets.on('connection', (socket) => {
  const probe = new Set();
  socket.on('message', (raw) => {
    const [type, id, ...filters] = JSON.parse(String(raw));
    if (type === 'REQ' && filters.some((filter) => filter['#t']?.includes(retentionTag))) {
      probe.add(id);
      wire.push({ type, id });
    } else if (type === 'CLOSE' && probe.delete(id)) wire.push({ type, id });
  });
  relay.route({
    send: (text) => socket.send(text),
    onMessage: (fn) => socket.on('message', fn),
    onClose: (fn) => socket.on('close', fn),
  });
});
try {
  cpSync(process.env.LKJSTR_SMOKE_DIST ?? join(repository, 'dist'), temp, { recursive: true });
  writeFileSync(join(temp, `fixture-${digest}.txt`), artifact);
  writeFileSync(join(temp, `fixture-${retentionHash}.txt`), retentionArtifact);
  cpSync(join(repository, 'napplets/lava-lamp.html'), join(temp, `fixture-${lavaHash}.txt`));
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  const relayUrl = `ws://127.0.0.1:${http.address().port}`;
  const hook = `const artifactFetch = self.fetch.bind(self); self.fetch = (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input.url ?? input, location);
    if (url.pathname === '/${digest}' || url.pathname === '/${lavaHash}' || url.pathname === '/${retentionHash}')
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
    executablePath: process.env.LAVA89_CHROME,
    args: [
      '--no-sandbox',
      '--disable-background-networking',
      '--ignore-certificate-errors',
      '--enable-unsafe-swiftshader',
    ],
  });

  async function context(width, colorScheme, preserveMoves = true, locale = 'en-US') {
    const ctx = await browser.newContext({
      viewport: { width, height: width < 500 ? 844 : 900 },
      locale,
      colorScheme,
      serviceWorkers: 'block',
    });
    if (!preserveMoves) await ctx.addInitScript(() => delete Element.prototype.moveBefore);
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

  async function signIn(page) {
    await page.goto(base);
    await page.locator('.acct.out').click();
    await page.locator('.view[data-kind="account"]:visible [data-f="extension"]').click();
    await page.locator('.acct:not(.out)').waitFor();
  }
  await checkNappletRetention({
    context,
    signIn,
    fixtureRef: retentionRef,
    otherRefs: otherRetention.map((event) => nevent(event.id)),
    wire,
    relay,
    signed,
  });
  if (!process.argv.includes('--retention-only')) {
    const ctx = await context(1440, 'light');
    const page = await ctx.newPage();
    const child = (page) =>
      page
        .frameLocator('iframe.napplet-frame:visible')
        .frameLocator('iframe[sandbox="allow-scripts"]');
    await signIn(page);
    await page
      .locator('.bar')
      .getByTitle(/^New tab/)
      .click();
    await page
      .locator('.launcher:visible')
      .getByRole('button', { name: /^Napplets/ })
      .click();
    const launcher = page.locator('.napplets-home:visible');
    await launcher.getByRole('heading', { name: 'All napplets' }).waitFor();
    await launcher.locator('.napplet-post b').getByText('Clock', { exact: true }).waitFor();
    await launcher.getByPlaceholder('Paste a napplet address or link').fill(fixtureRef);
    await launcher.locator('.napplet-open button').click();
    const frame = child(page);
    try {
      await frame.getByText('Published fixture read', { exact: true }).waitFor({ timeout: 15000 });
    } catch (error) {
      console.error({
        tab: await page.locator('.napplet-state').allTextContents(),
        artifact: await frame.locator('#state').allTextContents(),
        relayConnections: relay.opened(),
      });
      throw error;
    }
    await page.locator('.pane.cur .strip').getByTitle('Tile menu', { exact: true }).click();
    await page.getByRole('menuitem', { name: 'Open this post', exact: true }).click();
    const event = page.locator(`.note[data-note="${manifest.id}"]:visible`);
    await event.locator('.nhead').getByText('Fixture author', { exact: true }).waitFor();
    await page.locator('.tab[data-view="napplet"]').click();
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
    await frame.getByRole('button', { name: 'Open fixture feed' }).click();
    await waitForLinkedFeed(page, actor.content, linkedFeed.title);
    await ctx.close();
    await checkLinkedFeeds({ context, base, actor, linkedFeed });
    await checkNappletMoves({ context, signIn });
    await checkNappletSamples({
      context,
      base,
      samples,
      child,
      signIn,
      capture,
      actor,
      fixtureRef,
    });
    const incomplete = await context(390, 'light');
    try {
      const pending = await incomplete.newPage();
      await signIn(pending);
      const query = Promise.withResolvers();
      unansweredToday = query.resolve;
      await pending.goto(`${base}/open/${samples['daily-note'].reference}`);
      const heading = child(pending).locator('#count');
      await heading.waitFor();
      await Promise.race([
        query.promise,
        new Promise((_, reject) =>
          setTimeout(() => reject(Error('No Daily note relay query')), 9000),
        ),
      ]);
      // Let the real finite read deadline expire without an EOSE from the relay.
      await pending.waitForTimeout(4700);
      assert.equal(await heading.textContent(), '—');
      assert.match(
        await child(pending).locator('#status').textContent(),
        /not yet verified|Could not read/,
      );
    } finally {
      unansweredToday = undefined;
      await incomplete.close();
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
  }
} finally {
  await browser?.close();
  server?.kill();
  for (const socket of sockets.clients) socket.terminate();
  sockets.close();
  http.close();
  rmSync(temp, { recursive: true, force: true });
}
