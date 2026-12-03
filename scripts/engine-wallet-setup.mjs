// Production WASM Worker, two separate loopback relays and a real FakeWallet-backed CDK mint.
import { createServer } from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import bundle from 'playwright-core/lib/utilsBundle';
import { schnorr } from '@noble/curves/secp256k1.js';
import { fakeRelay } from './browser-relay.mjs';
import { listFixture } from './engine-private-list-fixture.mjs';
import { listClient } from './engine-private-list-client.mjs';
import { localMint } from './wallet-setup-mint.mjs';
const pkg = resolve(process.env.LAVA89_ENGINE_PKG ?? 'tmp/engine-pkg');
const assert = (ok, label) => {
  if (!ok) throw Error(label);
  console.log('ok ' + label);
};
const relays = [fakeRelay(), fakeRelay()];
let mint, fixture, server, sockets, browser;
function boot(mintOrigin) {
  return `const WS=self.WebSocket, fetch0=self.fetch;
self.WebSocket=class extends WS{constructor(url,...args){if(new URL(url).origin!==self.location.origin.replace('http:','ws:'))throw Error('blocked socket');super(url,...args);}};
self.fetch=(input,...args)=>{const origin=new URL(typeof input==='string'?input:input.url,self.location.href).origin;if(![self.location.origin,${JSON.stringify(mintOrigin)}].includes(origin))throw Error('blocked fetch');return fetch0(input,...args);};
import init,{start} from './lava89_engine.js';const queued=[];self.onmessage=e=>queued.push(e);await init();self.engineHandle=start();const input=self.onmessage;for(const e of queued)input(e);`;
}
try {
  mint = await localMint();
  fixture = await listFixture();
  server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://fixture').pathname;
    if (path === '/')
      return res
        .writeHead(200, { 'content-type': 'text/html' })
        .end('<!doctype html><title>Wallet setup fixture</title>');
    if (path === '/worker.js')
      return res.writeHead(200, { 'content-type': 'text/javascript' }).end(boot(mint.origin));
    if (!['/lava89_engine.js', '/lava89_engine_bg.wasm'].includes(path))
      return res.writeHead(404).end();
    try {
      res
        .writeHead(200, {
          'content-type': path.endsWith('.wasm') ? 'application/wasm' : 'text/javascript',
        })
        .end(await readFile(join(pkg, path)));
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((ok, bad) => {
    server.once('error', bad);
    server.listen(0, '127.0.0.1', ok);
  });
  const origin = 'http://127.0.0.1:' + server.address().port,
    relay = origin.replace('http:', 'ws:');
  const routes = [relay + '/', relay + '/second'];
  sockets = new bundle.wsServer({ server });
  sockets.on('connection', (socket, req) => {
    if (req.url === '/bunker') return fixture.relay(socket);
    relays[req.url === '/second' ? 1 : 0].route({
      send: (raw) => socket.readyState === 1 && socket.send(raw),
      onMessage: (fn) => socket.on('message', fn),
      onClose: (fn) => socket.on('close', fn),
    });
  });
  const pubkey = fixture.first.pubkey,
    at = Math.floor(Date.now() / 1000) - 20;
  async function event(kind, tags, offset = 0) {
    return fixture.call({ kind, pubkey, created_at: at + offset, tags, content: '' });
  }
  const list = await event(
    10002,
    routes.map((r) => ['r', r]),
  );
  fixture.first.events.push(list);
  for (const fake of relays) for (const item of fixture.first.events) fake.add(item);
  const base = process.env.HOME + '/.cache/ms-playwright';
  const binary =
    process.env.LAVA89_CHROME ??
    join(
      base,
      (await readdir(base))
        .filter((n) => n.startsWith('chromium-'))
        .sort()
        .pop(),
      'chrome-linux64/chrome',
    );
  browser = await chromium.launch({ executablePath: binary, args: ['--no-sandbox'] });
  const client = (kind) =>
    listClient({ browser, origin, fixture, fake: relays[0], kind, allowedOrigins: [mint.origin] });
  const command = { type: 'setup', mints: [mint.origin], relays: routes };
  const relevant = (events) => events.filter((e) => [17375, 10019].includes(e.kind));
  function published() {
    return relays.flatMap((r) => relevant(r.published));
  }
  async function state(c, req, predicate) {
    const out = await c.until(
      (ms) => ms.some((m) => m.t === 'wallet.state' && m.req === req && predicate(m.state)),
      false,
      90000,
    );
    return out.filter((m) => m.t === 'wallet.state' && m.req === req && predicate(m.state)).at(-1)
      .state;
  }
  const op = (s, id, phase) => s.operations?.some((o) => o.id === id && o.phase === phase);
  const first = await client('local');
  let wallet, info;
  try {
    await first.send({ t: 'wallet.watch', req: 'watch', account: pubkey });
    await state(first, 'watch', (s) => s.phase === 'needs-setup');
    await first.send({ t: 'wallet.command', req: 'preview', account: pubkey, command });
    const preview = await state(first, 'watch', (s) => op(s, 'preview', 'awaiting-trust'));
    const approval = preview.operations[0].setupPreview;
    assert(
      approval.mints[0].keysets.length > 0 && approval.mints[0].url === mint.origin,
      'real mint info, sat keysets, cross-origin GET and POST',
    );
    assert(published().length === 0, 'preflight does not publish');
    await first.send({
      t: 'wallet.command',
      req: 'wrong',
      account: pubkey,
      command: { ...command, confirm: 'not-the-approval' },
    });
    assert(
      (await state(first, 'watch', (s) => op(s, 'wrong', 'failed'))).operations[0].error ===
        'conflict' && published().length === 0,
      'wrong trust approval cannot publish',
    );
    await first.send({
      t: 'wallet.command',
      req: 'reset',
      account: pubkey,
      command: { type: 'refresh' },
    });
    await state(first, 'watch', (s) => op(s, 'reset', 'complete') && s.phase === 'needs-setup');
    await first.send({ t: 'wallet.command', req: 'new-preview', account: pubkey, command });
    const again = await state(first, 'watch', (s) => op(s, 'new-preview', 'awaiting-trust'));
    await first.send({
      t: 'wallet.command',
      req: 'confirm',
      account: pubkey,
      command: { ...command, confirm: again.operations[0].setupPreview.approval },
    });
    const ready = await state(
      first,
      'watch',
      (s) => op(s, 'confirm', 'complete') || op(s, 'confirm', 'failed'),
    );
    assert(
      ready.phase === 'ready' && ready.nutzapInfo.phase === 'ready',
      'setup readback ready (' + ready.operations[0].error + ')',
    );
    for (const fake of relays)
      assert(relevant(fake.published).length === 2, 'each write relay received one pair');
    [wallet, info] = relevant(relays[0].published).sort((a, b) => b.kind - a.kind);
    assert(
      wallet.kind === 17375 && info.kind === 10019 && wallet.tags.length === 0,
      'wallet and Nutzap records',
    );
    assert(
      relevant(relays[1].published).every((e) => [wallet.id, info.id].includes(e.id)),
      'identical signed records on both relays',
    );
    const plain = await fixture.call({
      crypto: { operation: 'nip44.decrypt', peer: pubkey, data: wallet.content },
    });
    const tags = JSON.parse(plain.value),
      secret = tags.find((t) => t[0] === 'privkey')[1];
    const key = Buffer.from(schnorr.getPublicKey(Buffer.from(secret, 'hex'))).toString('hex');
    assert(
      key !== pubkey && key === ready.nutzapInfo.pubkey && !JSON.stringify(ready).includes(secret),
      'separate key and secret-free projection',
    );
    await first.send({ t: 'wallet.command', req: 'again', account: pubkey, command });
    const refused = await state(first, 'watch', (s) => op(s, 'again', 'failed'));
    assert(
      refused.operations[0].error === 'conflict' && published().length === 4,
      'existing wallet refused without replace',
    );
  } finally {
    await first.close();
  }
  const second = await client('remote');
  try {
    await second.send({ t: 'wallet.watch', req: 'watch', account: pubkey });
    const ready = await state(second, 'watch', (s) => s.phase !== 'loading');
    assert(
      ready.phase === 'ready' &&
        ready.nutzapInfo.phase === 'ready' &&
        ready.nutzapInfo.pubkey === info.tags[0][1],
      'second independent NIP-46 client discovers same key',
    );
    const mismatch = await event(
      10019,
      [...info.tags.filter((t) => t[0] !== 'pubkey'), ['pubkey', pubkey]],
      60,
    );
    for (const fake of relays) fake.add(mismatch);
    await second.send({
      t: 'wallet.command',
      req: 'refresh',
      account: pubkey,
      command: { type: 'refresh' },
    });
    const bad = await state(
      second,
      'watch',
      (s) => op(s, 'refresh', 'complete') || op(s, 'refresh', 'failed'),
    );
    assert(
      bad.phase === 'partial' && bad.nutzapInfo.phase === 'mismatch',
      'mismatched public receiving key is not ready',
    );
    await second.send({ t: 'wallet.command', req: 'mismatch', account: pubkey, command });
    assert(
      (await state(second, 'watch', (s) => op(s, 'mismatch', 'failed'))).operations[0].error ===
        'conflict' && published().length === 4,
      'mismatch refused without publication',
    );
  } finally {
    await second.close();
  }
} finally {
  await browser?.close();
  await fixture?.close();
  if (sockets) {
    for (const s of sockets.clients) s.terminate();
    await new Promise((ok) => sockets.close(ok));
  }
  if (server?.listening) await new Promise((ok) => server.close(ok));
  await mint?.close();
}
