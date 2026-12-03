import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { schnorr } from '@noble/curves/secp256k1.js';
import { bech32 } from '@scure/base';
import { chromium } from 'playwright-core';
import { WebSocketServer } from 'ws';
import { fakeRelay } from '../../scripts/browser-relay.mjs';
import { fixtureSign } from './sync-extension-fixture.mjs';
import { tabShareBrowser } from './tab-share-browser.mjs';

const capture = process.env.LAVA89_TAB_SHARE_SHOTS;
if (capture) await mkdir(capture, { recursive: true });
const key = Buffer.alloc(32, 11);
const otherKey = Buffer.alloc(32, 12);
const pubkey = (secret) => Buffer.from(schnorr.getPublicKey(secret)).toString('hex');
const owner = pubkey(key);
const other = pubkey(otherKey);
const npub = (hex) => bech32.encode('npub', bech32.toWords(Buffer.from(hex, 'hex')));
const at = Math.floor(Date.now() / 1000);
const fake = fakeRelay();
const event = (secret, kind, content, tags, created_at = at - 60) =>
  fixtureSign(secret, { pubkey: pubkey(secret), kind, content, tags, created_at });
fake.add(event(key, 0, JSON.stringify({ name: 'Share fixture' }), []));
fake.add(event(otherKey, 0, JSON.stringify({ name: 'Receiving fixture' }), []));
fake.add(event(key, 3, '', [['p', other]]));
fake.add(event(otherKey, 3, '', [['p', owner]]));
const thread = event(otherKey, 1, 'A thread to share.', []);
fake.add(thread);
const channel = event(otherKey, 40, JSON.stringify({ name: 'Share fixture channel' }), []);
fake.add(channel);
for (let i = 0; i < 8; i++) {
  fake.add(
    event(
      otherKey,
      1,
      [
        'nostr is a protocol, not a platform.',
        'nostr: a quiet timeline today.',
        'A little nostr reading.',
        'nostr test note.',
      ][i % 4],
      [['t', 'nostr']],
      at - 120 - i * 90,
    ),
  );
}
const relayServer = createServer((_, response) => {
  response.writeHead(200, {
    'content-type': 'application/nostr+json',
    'access-control-allow-origin': '*',
  });
  response.end(JSON.stringify({ supported_nips: [50] }));
});
const sockets = new WebSocketServer({ server: relayServer });
sockets.on('connection', (socket) => {
  fake.route({
    send: (text) => socket.send(text),
    onMessage: (fn) => socket.on('message', fn),
    onClose: (fn) => socket.on('close', fn),
  });
});
relayServer.listen(0, '127.0.0.1');
await once(relayServer, 'listening');
const relay = `ws://127.0.0.1:${relayServer.address().port}`;
const app = spawn(process.execPath, [
  'web/scripts/serve.ts',
  '--port=0',
  `--test-relay=${relay}`,
  '--test-relay-info',
  ...(process.env.LKJSTR_SMOKE_DIST ? [`--dist=${process.env.LKJSTR_SMOKE_DIST}`] : []),
]);
let browser;
try {
  const [line] = await Promise.race([
    once(app.stdout, 'data'),
    once(app, 'exit').then(([code]) => {
      throw new Error(`app exited ${code}`);
    }),
  ]);
  const base = String(line).trim();
  browser = await chromium.launch({
    executablePath:
      process.env.LAVA89_CHROME ??
      `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`,
    args: ['--no-sandbox'],
  });
  const { cases, ownKinds, unsupportedKinds, profile, showMenu, copyCase, receive, menu } =
    tabShareBrowser({
      browser,
      base,
      relay,
      other,
      threadId: thread.id,
      channelId: channel.id,
      npub,
      capture,
    });
  const sender = await profile(1440, 'light', owner, true);
  const recipient = await profile(1440, 'light', other);
  const guest = await profile(390, 'light', undefined);
  try {
    for (const c of cases) {
      const expected = {
        kind: c.kind === 'home' ? 'their-home' : c.kind,
        state: { ...c.state, ...(c.kind === 'home' ? { pubkey: owner } : {}) },
      };
      const name =
        c.variant === 2 && ['global', 'home'].includes(c.kind)
          ? `1440-light-menu-${c.kind}`
          : undefined;
      const link = await copyCase(sender.page, c, name);
      await receive(
        recipient.page,
        link,
        expected,
        true,
        c.kind === 'global' && c.variant === 2 ? '1440-light-received' : undefined,
      );
      await receive(
        guest.page,
        link,
        expected,
        false,
        c.kind === 'global' && c.variant === 2 ? '390-light-received' : undefined,
      );
      console.log(`ok tab share ${c.kind} ${c.variant}`);
    }
    for (const id of ownKinds) {
      const link = await copyCase(sender.page, { kind: id, id });
      assert.equal(link, `https://lava89.lkjsxc.com/t/${id}`);
      await receive(
        recipient.page,
        link,
        { kind: id, state: {} },
        true,
        id === 'messages' ? '1440-light-own-messages' : undefined,
      );
      if (['messages', 'wallet', 'settings'].includes(id)) {
        await receive(guest.page, link, { kind: id, state: {} }, false);
      }
      console.log(`ok recipient-own tab ${id}`);
    }
    for (const id of unsupportedKinds) {
      await showMenu(sender.page, id);
      assert.equal(
        await menu(sender.page)
          .getByRole('menuitem', { name: /^Copy link/ })
          .count(),
        0,
        id,
      );
      await sender.page.keyboard.press('Escape');
    }
    await receive(
      recipient.page,
      'https://lava89.lkjsxc.com/t/messages?pubkey=sender&draft=private',
      { kind: 'messages', state: {} },
      true,
    );
    const bad = 'https://lava89.lkjsxc.com/t/global?media=unknown&reposts=0&future=1';
    const expected = {
      kind: 'global',
      state: { filter: { reposts: false }, unsupportedFilters: true },
    };
    await receive(recipient.page, bad, expected, true, '1440-light-unsupported');
    await receive(guest.page, bad, expected, false, '390-light-unsupported');
    assert.deepEqual([...sender.errors, ...recipient.errors, ...guest.errors], []);
  } finally {
    await Promise.all([sender.context.close(), recipient.context.close(), guest.context.close()]);
  }
  if (capture) {
    for (const theme of ['light', 'dark']) {
      const source = await profile(390, theme, owner, true);
      const target = await profile(390, theme, undefined);
      try {
        for (const kind of ['global', 'home']) {
          const c = cases.find((c) => c.kind === kind && c.variant === 2);
          const link = await copyCase(source.page, c, `390-${theme}-menu-${kind}`);
          if (kind === 'global')
            await receive(
              target.page,
              link,
              { kind, state: c.state },
              false,
              `390-${theme}-received`,
            );
        }
        await receive(
          target.page,
          'https://lava89.lkjsxc.com/t/global?media=future&reposts=0',
          { kind: 'global', state: { filter: { reposts: false }, unsupportedFilters: true } },
          false,
          `390-${theme}-unsupported`,
        );
      } finally {
        await Promise.all([source.context.close(), target.context.close()]);
      }
    }
  }
  assert.equal(fake.published.length, 0, 'no relay writes');
  console.log('ok browser portable tab links');
} finally {
  await browser?.close();
  app.kill();
  for (const socket of sockets.clients) socket.terminate();
  sockets.close();
  relayServer.close();
}
