// A production Worker, real cross-origin HTTPS and synthetic signed invoices.
// The fixture never connects to a public relay and cannot settle an invoice.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createHttps } from 'node:https';
import { extname, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import jsQR from 'jsqr';
import { chromium } from 'playwright-core';
import { WebSocketServer } from 'ws';
import { installExtension } from './smoke-visitors.mjs';
import { fakeWallet, watchPayments } from './zap-wallet-fixture.mjs';

const dist = resolve(process.env.ZAP_QR_DIST ?? 'dist');
const out = resolve(process.env.ZAP_QR_CAPTURE_DIR ?? 'tmp/zap-qr');
mkdirSync(out, { recursive: true });
const fixture = spawn(
  resolve(process.env.CARGO_TARGET_DIR ?? 'target', 'debug/examples/zap-fixtures'),
);
const lines = createInterface({ input: fixture.stdout })[Symbol.asyncIterator]();
const next = async () => {
  const line = await lines.next();
  assert(!line.done, 'native fixture ended');
  return JSON.parse(line.value);
};
const seed = await next();
let queue = Promise.resolve();
function native(op) {
  const job = queue.then(() => {
    fixture.stdin.write(JSON.stringify(op) + '\n');
    return next();
  });
  queue = job.catch(() => {});
  return job;
}
const sender = await native({
  op: 'event',
  author: 3,
  kind: 1,
  content: 'Fixture sender',
  tags: [],
});
const noAddress = await native({
  op: 'event',
  author: 2,
  kind: 0,
  content: '{"name":"zap fixture recipient"}',
  tags: [],
});
const lnurl = 'https://zap.fixture.invalid';
const tls = process.env.ZAP_QR_TLS;
const csp = readFileSync('web/scripts/workspace.csp', 'utf8').trim();
const modes = [
  'qr',
  'profile',
  'renewed',
  'cors',
  'amount',
  'bad',
  'wrong',
  'refused',
  'invoice-refused',
  'offline',
  'no-address',
  'wallet-paid',
  'wallet-down',
  'wallet-late',
  'wallet-refuse',
  'wallet-drop',
  'wallet-hangup',
];
let mode = 'qr';
let issued, receipt, callbackCalls, signs, publications;
const listen = async (server) => {
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return server.address().port;
};
const app = createServer((req, res) => {
  let file = resolve(dist, '.' + new URL(req.url, 'http://fixture.invalid').pathname);
  if (!file.startsWith(dist + '/') || !existsSync(file)) file = resolve(dist, 'index.html');
  const ext = extname(file);
  const mime = {
    '.html': 'text/html',
    '.js': 'text/javascript',
    '.css': 'text/css',
    '.wasm': 'application/wasm',
    '.json': 'application/json',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
  }[ext];
  if (!mime) return res.writeHead(204).end();
  res.setHeader('Content-Type', mime);
  res.setHeader(
    'Content-Security-Policy',
    csp.replace("connect-src 'self'", "connect-src 'self' " + relayOrigin),
  );
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.end(readFileSync(file));
});
const base = 'http://127.0.0.1:' + (await listen(app));
const relayOrigin = base.replace('http:', 'ws:');
const wallet = fakeWallet();
const sockets = new WebSocketServer({
  server: app,
  verifyClient: ({ req }, accept) => (req.url === '/wallet' ? wallet.admit(accept) : accept(true)),
});
const subscriptions = new Map();
const matches = (ev, f) =>
  (!f.kinds || f.kinds.includes(ev.kind)) &&
  (!f.ids || f.ids.some((id) => ev.id.startsWith(id))) &&
  (!f.authors || f.authors.some((key) => ev.pubkey.startsWith(key))) &&
  (!f.since || ev.created_at >= f.since) &&
  (!f.until || ev.created_at <= f.until) &&
  Object.entries(f)
    .filter(([name]) => name.startsWith('#'))
    .every(([name, values]) =>
      ev.tags.some((tag) => tag[0] === name.slice(1) && values.includes(tag[1])),
    );
function send(socket, data) {
  if (socket.readyState === 1) socket.send(JSON.stringify(data));
}
sockets.on('connection', (socket, request) => {
  if (request.url === '/wallet') return wallet.serve(socket);
  const subs = new Map();
  subscriptions.set(socket, subs);
  socket.on('close', () => subscriptions.delete(socket));
  socket.on('message', (frame) => {
    const [command, id, ...filters] = JSON.parse(frame);
    if (command === 'REQ') {
      subs.set(id, filters);
      for (const ev of [
        seed.note,
        mode === 'no-address' ? noAddress : seed.metadata,
        ...(receipt ? [receipt] : []),
      ])
        if (filters.some((f) => matches(ev, f))) send(socket, ['EVENT', id, ev]);
      send(socket, ['EOSE', id]);
    } else if (command === 'CLOSE') subs.delete(id);
    else if (command === 'EVENT') {
      publications++;
      send(socket, ['OK', id.id, true, '']);
    }
  });
});
const provider = createHttps(
  { key: readFileSync(tls + '/key.pem'), cert: readFileSync(tls + '/cert.pem') },
  async (req, res) => {
    const url = new URL(req.url, lnurl);
    res.setHeader('Content-Type', 'application/json');
    if (mode !== 'cors' || url.pathname !== '/callback')
      res.setHeader('Access-Control-Allow-Origin', '*');
    if (url.pathname === '/.well-known/lnurlp/receiver') {
      res.end(
        JSON.stringify({
          tag: 'payRequest',
          allowsNostr: true,
          nostrPubkey: seed.provider,
          callback: lnurl + '/callback',
          minSendable: mode === 'amount' ? 100_000 : 1000,
          maxSendable: 1_000_000,
          metadata: JSON.stringify([
            ['text/plain', 'Fixture'],
            ['text/identifier', 'receiver@zap.fixture.invalid'],
          ]),
        }),
      );
      return;
    }
    if (url.pathname !== '/callback') return res.writeHead(404).end();
    callbackCalls++;
    if (mode === 'invoice-refused')
      return res.end(JSON.stringify({ status: 'ERROR', reason: 'Fixture refusal' }));
    if (mode === 'bad') return res.end(JSON.stringify({ pr: 'not-a-bolt11-invoice' }));
    try {
      const request = url.searchParams.get('nostr');
      const event = JSON.parse(request);
      assert.equal(event.kind, 9734);
      assert.equal(event.tags.find((tag) => tag[0] === 'amount')[1], '21000');
      const response = await native({
        op: 'invoice',
        request,
        ...(mode === 'wrong' ? { amountMsat: 22_000 } : {}),
      });
      issued = response;
      res.end(JSON.stringify({ pr: response.pr }));
    } catch {
      res.writeHead(500).end();
    }
  },
);
const tlsPort = await listen(provider);
const browser = await chromium.launch({
  executablePath: process.env.LKJSTR_CHROME || undefined,
  args: [
    '--no-sandbox',
    '--disable-background-networking',
    '--no-proxy-server',
    '--host-resolver-rules=MAP zap.fixture.invalid 127.0.0.1:' + tlsPort,
  ],
});
const errors = [];
const words = {
  cors: process.env.ZAP_QR_BASELINE
    ? 'You are offline'
    : 'Could not reach their Lightning service. Nothing was paid',
  amount: 'Choose an amount their Lightning service accepts',
  bad: 'The invoice did not match this zap, so nothing was paid',
  wrong: 'The invoice did not match this zap, so nothing was paid',
  refused: 'Your signer refused to sign',
  'invoice-refused': 'Their Lightning service declined to make an invoice. Nothing was paid',
  offline: 'You are offline',
  'no-address': 'They have not set a Lightning address',
};
async function connectWallet(page) {
  wallet.mode = 'pay';
  await page.locator('.tab[data-view="settings"]').click();
  const form = page.locator('.view[data-kind="settings"]:visible .wallet-form');
  await form.waitFor();
  await page.evaluate(
    (text) => navigator.clipboard.writeText(text),
    wallet.uri(relayOrigin + '/wallet'),
  );
  await form.locator('input').focus();
  await page.keyboard.press('Control+V');
  await form.getByRole('button', { name: 'Connect' }).click();
  await page.locator('.wallet-connected:visible').waitFor();
}
/** A payment that never left can be tried again; one that may have left is asked for once, whatever the page sends. */
async function walletPays(page, zap, scenario, shot) {
  const pay = zap.getByRole('button', { name: 'Pay with connected wallet' });
  const line = (text) => zap.locator('.zap-line').getByText(text).waitFor({ timeout: 40_000 });
  await pay.waitFor();
  wallet.mode = scenario.slice('wallet-'.length).replace('paid', 'pay');
  wallet.dials = 0;
  wallet.paid = [];
  await pay.click();
  if (['down', 'late'].includes(wallet.mode)) {
    await line('Your wallet could not be reached. Nothing was paid');
    assert.equal(wallet.dials, 1);
    wallet.release();
    await page.waitForTimeout(500);
    assert.deepEqual(wallet.paid, [], 'a late connection carries no payment');
    await shot('unsent');
    wallet.mode = 'pay';
    await pay.click();
    await line('Paid 21 sats');
  } else
    await line(
      {
        pay: 'Paid 21 sats',
        refuse: 'The connected wallet said no',
        drop: 'The wallet did not confirm payment',
        hangup: 'The wallet did not confirm payment',
      }[wallet.mode],
    );
  const asked = scenario === 'wallet-hangup' ? wallet.paid.length : 1;
  assert.deepEqual(wallet.paid, Array(asked).fill(issued.pr));
  assert.ok(asked <= 1);
  assert.equal(await pay.count(), 0);
  await shot('settled');
  wallet.mode = 'pay';
  const again = await page.evaluate(() => window.payAgain());
  assert.equal(again.ok, false);
  assert.equal(again.error.code, 'wallet-uncertain');
  await page.waitForTimeout(500);
  assert.equal(wallet.paid.length, asked, 'never asked for twice');
}
/** The first invoice runs out on the page's clock and is renewed; its receipt then arrives late. */
async function renewed(page, zap, shot) {
  await zap.locator('.zap-handoff').waitFor();
  const first = issued;
  await page.waitForTimeout(1100); // the second request carries a later time, so its own id
  await page.evaluate(() => {
    const now = Date.now;
    Date.now = () => now() + 86_400_000;
    window.fixtureClockBack = () => {
      Date.now = now;
    };
  });
  const again = zap.getByRole('button', { name: 'New invoice' });
  await again.waitFor();
  await shot('expired');
  await page.evaluate(() => window.fixtureClockBack());
  await again.click();
  await zap.locator('.zap-handoff').waitFor();
  assert.equal(callbackCalls, 2);
  assert.notEqual(issued.pr, first.pr);
  await shot('second');
  return first.fixtureReceipt;
}
function deliver(event) {
  receipt = event;
  for (const [socket, subs] of subscriptions)
    for (const [id, filters] of subs)
      if (filters.some((f) => matches(event, f))) send(socket, ['EVENT', id, event]);
}
async function run(width, scenario) {
  mode = scenario;
  issued = receipt = undefined;
  callbackCalls = signs = publications = 0;
  const context = await browser.newContext({
    viewport: { width, height: width === 390 ? 844 : 900 },
    locale: 'en-US',
    hasTouch: width === 390,
    isMobile: width === 390,
    colorScheme: 'light',
    ignoreHTTPSErrors: true,
    serviceWorkers: 'block',
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  try {
    await context.addInitScript(
      (tabs) => {
        if (location.protocol !== 'http:') return;
        localStorage.setItem('lkjstr:migration', JSON.stringify('owner-audit-1'));
        localStorage.setItem('lkjstr:settings', JSON.stringify({ language: 'en' }));
        for (const id of ['guest', 'main']) {
          const key = 'lkjstr:layout:' + id;
          if (!localStorage.getItem(key))
            localStorage.setItem(key, JSON.stringify({ type: 'pane', id, tabs, active: 'global' }));
        }
        window.SharedWorker = undefined;
      },
      scenario.startsWith('wallet-') ? ['global', 'settings'] : ['global'],
    );
    if (scenario.startsWith('wallet-')) await context.addInitScript(watchPayments);
    if (scenario === 'qr' && !process.env.ZAP_QR_BASELINE) {
      await context.addInitScript(() => {
        window.fixtureWalletCalls = 0;
        window.webln = {
          enable: async () => {
            window.fixtureWalletCalls++;
          },
          sendPayment: async () => {
            window.fixtureWalletCalls++;
            throw Error('Fixture wallet must not pay');
          },
        };
      });
    }
    await context.routeWebSocket('**/*', (route) =>
      route.url().startsWith(relayOrigin + '/') ? route.connectToServer() : route.close(),
    );
    await context.route('**/*', (route) => {
      const origin = new URL(route.request().url()).origin;
      return origin === base || origin === lnurl ? route.continue() : route.abort();
    });
    await context.exposeFunction('fixtureSign', (event) => {
      if (event.kind === 9734) {
        signs++;
        if (scenario === 'refused') throw Error('fixture signer refused');
      }
      return native({
        op: 'event',
        author: 3,
        kind: event.kind,
        tags: event.tags,
        content: event.content,
        at: event.created_at,
      });
    });
    await installExtension(context, relayOrigin + '/timeline', sender.pubkey, errors);
    const page = await context.newPage();
    await page.goto(base);
    await page.locator('.acct.out').click();
    await page.locator('[data-f="extension"]').click();
    await page.locator('.acct:not(.out)').first().waitFor();
    if (scenario.startsWith('wallet-')) await connectWallet(page);
    await page.locator('.tab[data-view="global"]').click();
    const target = page
      .locator('.view[data-kind="global"] .note')
      .filter({ hasText: 'Zap provider conformance fixture' })
      .first();
    if (scenario === 'profile') {
      await target.locator('.nhead .name').click();
      await page.locator('.view[data-kind="profile"]:visible .profile-zap').click();
    } else await target.locator('.a-zap').click();
    const zap = page.locator('.view[data-kind="zap"]:visible');
    await zap.getByRole('button', { name: '21 sats', exact: true }).click();
    const submit = zap.getByRole('button', { name: 'Zap 21 sats', exact: true });
    if (!['amount', 'no-address'].includes(scenario)) {
      await submit.waitFor();
      await page.waitForFunction(
        () =>
          !document.querySelector('.view[data-kind="zap"] .zap-form button[type=submit]').disabled,
      );
      if (scenario === 'offline') await context.setOffline(true);
      await submit.click();
    }
    const status = zap.locator('.zap-line[role="status"]');
    if (words[scenario]) {
      await status
        .getByText(words[scenario], { exact: false })
        .waitFor({ timeout: 10000 })
        .catch(async (error) => {
          console.log(
            'failure',
            scenario,
            await status.textContent(),
            callbackCalls,
            signs,
            await zap.locator('canvas.zap-qr').count(),
          );
          await page.screenshot({ path: resolve(out, 'debug-' + scenario + '.png') });
          throw error;
        });
      assert.equal(await zap.locator('canvas.zap-qr').count(), 0);
      if (scenario === 'cors') assert.equal(callbackCalls, 1);
      if (['amount', 'no-address'].includes(scenario)) assert.equal(signs, 0);
      if (scenario === 'refused') assert.equal(callbackCalls, 0);
      await page.screenshot({ path: resolve(out, scenario + '-' + width + '.png') });
      if (scenario === 'offline') await context.setOffline(false);
    } else if (scenario.startsWith('wallet-'))
      await walletPays(page, zap, scenario, (name) =>
        page.screenshot({ path: resolve(out, `${scenario}-${name}-${width}.png`) }),
      );
    else if (scenario === 'renewed') {
      const shot = (name) =>
        page.screenshot({ path: resolve(out, `renewed-${name}-${width}.png`) });
      deliver(await renewed(page, zap, shot));
      await status.getByText('Zapped 21 sats').waitFor();
      assert.equal(await zap.locator('.zap-handoff:visible').count(), 0);
      await shot('settled');
    } else {
      const qr = zap.locator('canvas.zap-qr');
      if (width === 390) await zap.locator('.zap-show-qr').click();
      await qr.waitFor();
      await page.waitForFunction(() => document.querySelector('canvas.zap-qr')?.width === 480);
      const pixels = await qr.evaluate((canvas) => ({
        width: canvas.width,
        height: canvas.height,
        data: Array.from(
          canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data,
        ),
      }));
      const decoded = jsQR(Uint8ClampedArray.from(pixels.data), pixels.width, pixels.height);
      assert.equal(
        process.env.ZAP_QR_BASELINE ? decoded?.data.toLowerCase() : decoded?.data,
        issued.pr,
      );
      assert.equal(
        await zap.locator('a.zap-open-wallet').getAttribute('href'),
        'lightning:' + issued.pr,
      );
      assert.equal(
        await zap.getByRole('button', { name: 'Pay with connected wallet' }).count(),
        scenario === 'qr' && !process.env.ZAP_QR_BASELINE ? 1 : 0,
      );
      if (scenario === 'qr' && !process.env.ZAP_QR_BASELINE)
        assert.equal(await page.evaluate(() => window.fixtureWalletCalls), 0);
      await zap.getByRole('button', { name: 'Copy invoice' }).click();
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), issued.pr);
      assert.equal(signs, 1);
      assert.equal(callbackCalls, 1);
      await page.screenshot({ path: resolve(out, scenario + '-' + width + '.png') });
      deliver(issued.fixtureReceipt);
      await status.getByText('Zapped 21 sats').waitFor();
      assert.equal(await zap.locator('canvas.zap-qr:visible').count(), 0);
    }
    assert.equal(publications, 0);
    console.log('ok zap qr', width, scenario);
  } finally {
    await context.close();
  }
}
try {
  for (const width of (process.env.ZAP_QR_WIDTHS ?? '390,1440').split(',').map(Number))
    for (const scenario of process.env.ZAP_QR_MODES?.split(',') ?? modes)
      await run(width, scenario);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  for (const socket of sockets.clients) socket.terminate();
  sockets.close();
  provider.close();
  app.close();
  fixture.kill();
}
