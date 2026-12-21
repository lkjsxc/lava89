// Drive the packaged example's consent card and relay ledger from an installed package.
// Disposable loopback relays and a fixture NIP-07 signer only. Set LAVA89LIB_EXAMPLE_SHOTS=DIR for screenshots.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { resolve, join, extname } from 'node:path';
import { chromium, webkit } from 'playwright-core';
import { WebSocketServer } from 'ws';
import { actor } from './library-browser-relay.mjs';

const pkg = resolve(process.argv[2], 'node_modules/lava89lib');
const shots = process.env.LAVA89LIB_EXAMPLE_SHOTS;
const author = actor(), user = actor();
const now = () => Math.floor(Date.now() / 1000);
const open = author.sign({ kind: 1, created_at: now(), tags: [], content: 'Open relay note' });
const member = author.sign({ kind: 1, created_at: now() + 1, tags: [], content: 'Members-only note' });
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm' };
const http = createServer(async (req, res) => {
  try {
    const file = resolve(pkg, '.' + new URL(req.url, 'http://127.0.0.1').pathname);
    if (!file.startsWith(pkg + '/')) throw new Error('invalid path');
    res.setHeader('Content-Type', mime[extname(file)] ?? 'application/octet-stream');
    res.end(await readFile(file));
  } catch { res.statusCode = 404; res.end(); }
});
await new Promise(yes => http.listen(0, '127.0.0.1', yes));

// /auth requires NIP-42, /open answers, /blocked closes every read with relay text.
const relays = new WebSocketServer({ port: 0, host: '127.0.0.1' });
await new Promise(yes => relays.once('listening', yes));
const state = { block: false, challenges: 0, auths: 0, sockets: new Set() };
relays.on('connection', (socket, req) => {
  const path = new URL(req.url, 'http://127.0.0.1').pathname;
  if (path === '/auth' && state.block) return socket.terminate();
  const send = (...frame) => socket.send(JSON.stringify(frame));
  let authorized = false;
  if (path === '/auth') {
    state.sockets.add(socket);
    socket.on('close', () => state.sockets.delete(socket));
    send('AUTH', 'challenge-' + ++state.challenges);
  }
  socket.on('message', raw => {
    const [type, value] = JSON.parse(raw);
    if (type === 'AUTH') { authorized = true; state.auths++; send('OK', value.id, true, ''); }
    if (type !== 'REQ') return;
    if (path === '/blocked') send('CLOSED', value, 'blocked: this fixture accepts no readers');
    else if (path === '/auth' && !authorized) send('CLOSED', value, 'auth-required: members only');
    else { send('EVENT', value, path === '/auth' ? member : open); send('EOSE', value); }
  });
});
const base = 'ws://127.0.0.1:' + relays.address().port;
const urls = ['/auth', '/open', '/blocked'].map(path => base + path);
const delay = ms => new Promise(yes => setTimeout(yes, ms));
async function until(test, what) {
  for (let i = 0; i < 200; i++) { if (await test()) return; await delay(50); }
  throw new Error('not settled: ' + what);
}

async function run(name, engine) {
  state.auths = 0;
  const browser = await engine.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    await page.exposeFunction('fixturePubkey', async () => user.pubkey);
    await page.exposeFunction('fixtureSign', async event => user.sign(event));
    await page.addInitScript(() => {
      window.signer = { mode: 'sign', calls: 0 };
      window.nostr = {
        getPublicKey: () => window.fixturePubkey(),
        signEvent(event) {
          window.signer.calls++;
          if (window.signer.mode !== 'hold') return window.fixtureSign(event);
          return new Promise(yes => { window.signer.release = () => yes(window.fixtureSign(event)); });
        },
      };
    });
    await page.goto(`http://127.0.0.1:${http.address().port}/example/index.html`);
    await page.fill('#relays', urls.join('\n'));
    await page.check('#auth');
    const shot = async label => {
      if (!shots || name !== 'chromium') return;
      await mkdir(shots, { recursive: true });
      for (const [width, height, tag] of [[390, 844, 'phone'], [1280, 900, 'desktop']]) {
        await page.setViewportSize({ width, height });
        await page.screenshot({ path: join(shots, `${label}-${tag}.png`), fullPage: true });
      }
    };
    const card = () => page.textContent('#consent');
    const button = label => page.getByRole('button', { name: label, exact: true }).click();
    const idle = () => until(() => state.sockets.size === 0, 'idle /auth socket close');
    const read = async () => { await idle(); await page.click('#read'); };
    const done = () => page.waitForFunction(() => !document.getElementById('read').disabled, null, { timeout: 40000 });
    const row = async path => (await page.$$eval('#ledger li', items => items.map(item => item.innerText)))
      .find(text => text.includes(base + path)) ?? '';
    const asked = () => until(async () => (await card()).includes('Sign in to this relay?'), 'consent card');

    // Not now is an ordinary failure; other relays still answer.
    await read();
    await asked();
    assert.match(await card(), /\/auth/);
    await shot('1-consent-ask');
    await button('Not now');
    await done();
    assert.match(await row('/auth'), /Sign-in failed[\s\S]*closed \/ auth-failed/);
    assert.match(await row('/open'), /Complete[\s\S]*eose/);
    assert.match(await row('/blocked'), /Closed by relay[\s\S]*Relay says: blocked: this fixture accepts no readers/);
    await shot('2-ledger-not-now');

    // Stop waiting settles the call here; the signer's own window is not closed by us.
    await page.evaluate(() => { window.signer.mode = 'hold'; });
    await read();
    await asked();
    await button('Sign in');
    await until(async () => (await card()).includes('Waiting for your signer'), 'waiting card');
    await shot('3-consent-waiting');
    await button('Stop waiting');
    await until(async () => (await card()).includes("Your signer's window may still be open"), 'stopped card');
    await shot('4-consent-stopped');
    await done();
    assert.match(await row('/auth'), /auth-failed/);
    await page.evaluate(() => window.signer.release());
    await until(async () => (await page.textContent('#answers')).includes('nothing was sent'), 'late answer');
    assert.equal(state.auths, 0);

    // Approve.
    await page.evaluate(() => { window.signer.mode = 'sign'; });
    await read();
    await asked();
    await button('Sign in');
    await done();
    assert.match(await row('/auth'), /Complete/);
    assert.match(await page.textContent('#notes'), /Members-only note/);
    assert.equal(state.auths, 1);
    await shot('5-ledger-signed');

    // lava89lib withdraws the call when the socket goes away while the signer window is open.
    await page.evaluate(() => { window.signer.mode = 'hold'; });
    await read();
    await asked();
    await button('Sign in');
    await until(async () => (await card()).includes('Waiting for your signer'), 'waiting before withdrawal');
    state.block = true;
    for (const socket of state.sockets) socket.terminate();
    await until(async () => (await card()).includes('Request withdrawn'), 'withdrawn card');
    assert.match(await card(), /lava89lib cannot close it/);
    await done();
    assert.match(await row('/auth'), /Disconnected[\s\S]*connection-lost/);
    await shot('6-consent-withdrawn');
    await page.evaluate(() => window.signer.release());
    state.block = false;
    assert.equal(state.auths, 1);

    // Refuse lasts for this client; New client asks again.
    await page.evaluate(() => { window.signer.mode = 'sign'; });
    await read();
    await asked();
    await button('Refuse this relay');
    await done();
    assert.match(await row('/auth'), /Refused by you[\s\S]*auth-declined/);
    const calls = await page.evaluate(() => window.signer.calls);
    await read();
    await done();
    assert.equal(await card(), '');
    assert.match(await row('/auth'), /auth-declined/);
    assert.equal(await page.evaluate(() => window.signer.calls), calls);
    await shot('7-ledger-refused');
    await button('New client');
    await read();
    await asked();
    await button('Not now');
    await done();
    assert.deepEqual(errors, []);
    console.log('ok lava89lib example consent and ledger', name);
  } finally { await browser.close(); }
}

try {
  for (const [name, engine] of [['chromium', chromium], ['webkit', webkit]]) await run(name, engine);
} finally {
  for (const socket of relays.clients) socket.terminate();
  await new Promise(yes => relays.close(yes));
  await new Promise(yes => http.close(yes));
}
