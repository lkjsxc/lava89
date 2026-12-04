import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { bech32 } from '@scure/base';
import { chromium } from 'playwright-core';
import { WebSocketServer } from 'ws';
import { fakeRelay } from '../../scripts/browser-relay.mjs';
import { signed } from '../../scripts/nostr/test-fixture.mjs';
import { installExtension } from './smoke-visitors.mjs';

const root = resolve(import.meta.dirname, '../..');
const currentTime = Math.floor(Date.now() / 1000) - 30;
export const artifact =
  '<!doctype html><body><p id="napplet-fixture">Workspace fixture ready</p></body>';
export const slowArtifact = artifact.replace('Workspace fixture ready', 'Slow fixture ready');
const digest = (html) => createHash('sha256').update(html).digest('hex');
export const hash = digest(artifact);
const manifest = (name, d, at, html = artifact) =>
  signed(`Description for ${name}.`, '', at, {
    kind: 35129,
    tags: [
      ['d', d],
      ['title', name],
      ['x', digest(html)],
      ['server', 'https://blossom.fixture.example'],
    ],
  });
export const first = manifest('Workspace fixture', 'workspace-fixture', currentTime);
export const next = manifest('Workspace fixture revised', 'workspace-fixture', currentTime + 1);
export const hinted = manifest('Hinted fixture', 'hint-only', currentTime);
export const slow = manifest('Slow fixture', 'slow', currentTime, slowArtifact);
export const clock = JSON.parse(readFileSync(join(root, 'napplets/manifests.json'), 'utf8')).clock;

const tlv = (type, bytes) => Buffer.concat([Buffer.from([type, bytes.length]), bytes]);
const bech = (prefix, tags) => bech32.encode(prefix, bech32.toWords(Buffer.concat(tags)), 5000);
const hint = (relay) => (relay ? [tlv(1, Buffer.from(relay))] : []);
export const exact = (event, relay) =>
  bech('nevent', [tlv(0, Buffer.from(event.id, 'hex')), ...hint(relay)]);
export const address = (event, relay) =>
  bech('naddr', [
    tlv(0, Buffer.from(event.tags.find(([key]) => key === 'd')[1])),
    ...hint(relay),
    tlv(2, Buffer.from(event.pubkey, 'hex')),
    tlv(3, Buffer.from([0, 0, event.kind >> 8, event.kind & 255])),
  ]);

export async function withNappletTabsFixture(run) {
  const temp = mkdtempSync(join(tmpdir(), 'tabs-fixture-'));
  const relay = fakeRelay();
  const hints = fakeRelay();
  const errors = [];
  const requests = new Map();
  for (const event of [
    first,
    next,
    slow,
    signed(JSON.stringify({ name: 'Fixture author' }), '', currentTime, { kind: 0 }),
    ...Array.from({ length: 6 }, (_, i) =>
      manifest(`Local app ${i + 1}`, `local-${i}`, currentTime - i - 2),
    ),
  ])
    relay.add(event);
  hints.add(hinted);
  const http = createServer((req, res) => {
    const selected =
      req.url === `/artifact/${hash}`
        ? artifact
        : req.url === `/artifact/${digest(slowArtifact)}`
          ? slowArtifact
          : undefined;
    if (!selected) return res.writeHead(404).end();
    const count = (requests.get(req.url) ?? 0) + 1;
    requests.set(req.url, count);
    const send = () =>
      res
        .writeHead(200, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' })
        .end(selected);
    if (selected === slowArtifact) {
      const timer = setTimeout(send, count === 1 ? 30000 : 1600);
      res.on('close', () => clearTimeout(timer));
    } else send();
  });
  const sockets = new WebSocketServer({ server: http });
  sockets.on('connection', (socket, req) =>
    (req.url === '/hint' ? hints : relay).route({
      send: (text) => socket.send(text),
      onMessage: (fn) => socket.on('message', fn),
      onClose: (fn) => socket.on('close', fn),
    }),
  );
  let server, browser;
  try {
    http.listen(0, '127.0.0.1');
    await once(http, 'listening');
    const relayUrl = `ws://127.0.0.1:${http.address().port}`;
    cpSync(process.env.LKJSTR_SMOKE_DIST ?? join(root, 'dist'), temp, { recursive: true });
    const hook = `const realFetch = self.fetch.bind(self); self.fetch = (req, init) => {
      const url = new URL(typeof req === 'string' ? req : req.url, location);
      const artifact = url.pathname.match(/^\\/(${hash}|${digest(slowArtifact)})$/);
      if (artifact) return realFetch(new Request('${relayUrl.replace('ws:', 'http:')}/artifact/' + artifact[1], req));
      if (url.origin !== location.origin) throw new Error('Public HTTP blocked');
      return realFetch(req, init);
    };
    const FixtureSocket = WebSocket;
    self.WebSocket = class extends FixtureSocket {
      constructor(url, protocols) {
        if (new URL(url).origin !== '${relayUrl}') throw new Error('Public relay blocked');
        super(url, protocols);
      }
    };`;
    for (const file of readdirSync(temp).filter((name) =>
      /^engine-(shared|worker)-[a-f0-9]{16}\.js$/.test(name),
    )) {
      const path = join(temp, file);
      writeFileSync(path, `${hook}\n${readFileSync(path, 'utf8')}`);
    }
    server = spawn(
      process.execPath,
      [
        'scripts/serve.ts',
        `--dist=${temp}`,
        '--port=0',
        `--test-relay=${relayUrl}`,
        '--test-relay-info',
      ],
      { cwd: join(root, 'web') },
    );
    const [chunk] = await once(server.stdout, 'data');
    const base = String(chunk).trim();
    browser = await chromium.launch({
      executablePath: process.env.LAVA89_CHROME || undefined,
      args: ['--no-sandbox', '--disable-background-networking'],
    });
    const context = async (width, colorScheme, legacy = false) => {
      const ctx = await browser.newContext({
        viewport: { width, height: width === 390 ? 844 : 900 },
        colorScheme,
        hasTouch: width === 390,
        isMobile: width === 390,
        locale: 'en-US',
        serviceWorkers: 'block',
      });
      await ctx.addInitScript(
        ({ legacy, author }) => {
          if (
            window.top !== window ||
            location.protocol !== 'http:' ||
            globalThis.origin === 'null' ||
            localStorage.getItem('napplet-tabs-seeded')
          )
            return;
          localStorage.setItem('napplet-tabs-seeded', '1');
          const put = (key, value) => localStorage.setItem(`lkjstr:${key}`, JSON.stringify(value));
          const tabs = legacy ? ['napplets', 'applet~4'] : ['napplets', 'profile'];
          const pane = { type: 'pane', id: 'tabs-fixture', tabs, active: 'napplets' };
          put('migration', 'owner-audit-1');
          put('layout:guest', pane);
          put('layout:main', pane);
          put('view:main1:profile', { pubkey: author, show: 'all', title: 'Fixture author' });
          if (legacy)
            put('view:guest1:applet~4', {
              id: 'clock',
              title: 'Clock',
              layoutTarget: { id: 'clock' },
            });
        },
        { legacy, author: first.pubkey },
      );
      await ctx.addInitScript(() =>
        Object.defineProperty(globalThis, 'SharedWorker', { value: undefined }),
      );
      await ctx.exposeFunction('fixtureSign', (event) =>
        signed(event.content, '', event.created_at, { kind: event.kind, tags: event.tags }),
      );
      await installExtension(ctx, relayUrl, first.pubkey, errors);
      await ctx.route('**/*', (route) => {
        const url = new URL(route.request().url());
        return url.origin === base || url.origin === relayUrl.replace('ws:', 'http:')
          ? route.continue()
          : route.abort();
      });
      return ctx;
    };
    await run({
      base,
      context,
      requests,
      errors,
      hintedRelay: `${relayUrl}/hint`,
      hintConnections: hints.opened,
    });
  } finally {
    await browser?.close();
    server?.kill();
    for (const socket of sockets.clients) socket.terminate();
    sockets.close();
    http.close();
    rmSync(temp, { recursive: true, force: true });
  }
}
