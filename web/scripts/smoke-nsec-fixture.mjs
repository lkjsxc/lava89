// Loopback identities and relay services for the local key removal browser check.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { schnorr } from '@noble/curves/secp256k1.js';
import { WebSocketServer } from 'ws';
import { fakeBunker } from '../../scripts/browser-bunker.mjs';
import { fakeRelay } from '../../scripts/browser-relay.mjs';
import { bech32 } from './smoke-visitors.mjs';

const hex = (bytes) => Buffer.from(bytes).toString('hex');
const identity = () => {
  const secret = schnorr.utils.randomSecretKey();
  const pubkey = hex(schnorr.getPublicKey(secret));
  return { secret, pubkey };
};
const local = identity();
const other = identity();
const extension = identity();
const inputKey = bech32('nsec', hex(local.secret));
const publicKey = bech32('npub', other.pubkey);
const keyPattern = new RegExp(`\\b(?:nsec1|ncryptsec1)[a-z0-9]{58,}\\b|${hex(local.secret)}`, 'i');
export const hasKeyInDom = (page) =>
  page.evaluate(
    ({ source, flags }) => {
      const pattern = new RegExp(source, flags);
      return (
        pattern.test(document.body.innerText) || pattern.test(document.documentElement.outerHTML)
      );
    },
    { source: keyPattern.source, flags: keyPattern.flags },
  );

export async function openColdWorker(ctx, base) {
  // Force the next page to open its own Worker even if the SharedWorker is winding down.
  await ctx.addInitScript(() => {
    globalThis.SharedWorker = undefined;
    const NativeChannel = globalThis.MessageChannel;
    globalThis.MessageChannel = class extends NativeChannel {
      constructor() {
        super();
        this.port1.addEventListener('message', ({ data }) => {
          if (data?.t === 'accounts') globalThis.coldAccountCount = data.accounts.length;
        });
      }
    };
  });
  const fresh = await ctx.newPage();
  await fresh.goto(base);
  await fresh.waitForFunction(() => globalThis.coldAccountCount !== undefined);
  assert.equal(await fresh.evaluate(() => globalThis.coldAccountCount), 0);
  return fresh;
}
const profile = (name) => {
  const created_at = Math.floor(Date.now() / 1000);
  const content = JSON.stringify({ name });
  const id = createHash('sha256')
    .update(JSON.stringify([0, local.pubkey, created_at, 0, [], content]))
    .digest('hex');
  return {
    id,
    pubkey: local.pubkey,
    created_at,
    kind: 0,
    tags: [],
    content,
    sig: hex(schnorr.sign(Buffer.from(id, 'hex'), local.secret)),
  };
};

async function fixture() {
  const http = createServer();
  const ws = new WebSocketServer({ server: http });
  const relay = fakeRelay();
  relay.add(profile('Aoi'));
  const bunker = await fakeBunker(hex(local.secret));
  ws.on('connection', (socket, req) => {
    if (req.url === '/bunker') bunker.route(socket);
    else
      relay.route({
        send: (message) => socket.send(message),
        onMessage: (fn) => socket.on('message', fn),
        onClose: (fn) => socket.on('close', fn),
      });
  });
  await new Promise((done) => http.listen(0, '127.0.0.1', done));
  const relayUrl = `ws://127.0.0.1:${http.address().port}`;
  const serve = spawn(
    process.execPath,
    ['web/scripts/serve.ts', '--port=0', `--test-relay=${relayUrl}`],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  );
  const closed = once(serve, 'close');
  const close = async () => {
    serve.kill();
    await closed;
    await bunker.close();
    for (const socket of ws.clients) socket.terminate();
    ws.close();
    await new Promise((done) => http.close(done));
  };
  try {
    const base = await Promise.race([
      once(serve.stdout, 'data').then(([data]) => String(data).trim()),
      closed.then(() => {
        throw Error('test server exited');
      }),
    ]);
    const bunkerUrl = `bunker://${bunker.pubkey}?relay=${encodeURIComponent(`${relayUrl}/bunker`)}`;
    return { base, relay, relayUrl, bunkerUrl, remote: bunker.pubkey, close };
  } catch (error) {
    await close();
    throw error;
  }
}

export { extension, fixture, inputKey, keyPattern, local, other, publicKey };
