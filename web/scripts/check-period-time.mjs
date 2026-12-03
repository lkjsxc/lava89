import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { chromium, webkit } from 'playwright-core';
import { WebSocketServer } from 'ws';
import { fakeRelay } from '../../scripts/browser-relay.mjs';
import { signed } from '../../scripts/nostr/test-fixture.mjs';
import { checkPeriodLinks } from './check-period-link.mjs';
import { assertFullPeriod, checkJapanesePeriod } from './check-period-locales.mjs';

const boundary = Date.UTC(2025, 10, 15, 19, 5, 30) / 1000;
const fixtures = [-1, 0, 1].map((offset) =>
  signed(`period sample ${offset}`, '', boundary + offset),
);
const captures = process.env.PERIOD_CAPTURE_DIR;
if (captures) mkdirSync(captures, { recursive: true });

const fromDay = Date.UTC(2025, 10, 15, 5);
const toDay = Date.UTC(2025, 10, 16, 5) - 1;
const fromTime = boundary * 1000;
const toTime = fromTime + 999;
const relayServer = createServer();
const sockets = new WebSocketServer({ server: relayServer });
const fake = fakeRelay({ maxEvents: fixtures.length });
for (const event of fixtures) fake.add(event);
sockets.on('connection', (socket) =>
  fake.route({
    send: (data) => socket.send(data),
    onClose: (listener) => socket.on('close', listener),
    onMessage: (listener) => socket.on('message', listener),
  }),
);
relayServer.listen(0, '127.0.0.1');
await once(relayServer, 'listening');
const relay = `ws://127.0.0.1:${relayServer.address().port}/`;
const server = spawn(
  process.execPath,
  ['web/scripts/serve.ts', '--port=0', `--test-relay=${relay.slice(0, -1)}`],
  { stdio: ['ignore', 'pipe', 'inherit'] },
);
const stopServer = async () => {
  if (server.exitCode !== null || server.signalCode !== null) return;
  server.kill();
  await once(server, 'close');
};

async function seed(context, theme, initial = true, language = 'en') {
  await context.addInitScript(
    ({ relay, theme, initial, language }) => {
      if (window !== window.top || location.protocol !== 'http:') return;
      window.periodQueries = [];
      for (const proto of [Worker.prototype, MessagePort.prototype]) {
        const send = proto.postMessage;
        proto.postMessage = function (message, ...args) {
          if (message?.t === 'open' && ['global', 'their-home'].includes(message.query.source))
            window.periodQueries.push(message.query);
          return send.call(this, message, ...args);
        };
      }
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (text) => {
            window.periodCopied = text;
          },
        },
      });
      if (sessionStorage.getItem('period-seeded')) return;
      sessionStorage.setItem('period-seeded', '1');
      const put = (key, value) => localStorage.setItem(`lkjstr:${key}`, JSON.stringify(value));
      const tab = initial ? 'global' : 'docs';
      put('migration', 'owner-audit-1');
      put('layout:guest', { type: 'pane', id: 'period-fixture', tabs: [tab], active: tab });
      put('settings', { language, theme, showFilters: true, relaySync: false });
      put('relays:', [{ url: relay, read: true, write: false, search: true }]);
      if (initial)
        put('view:guest1:global', {
          filter: { open: true, start: '2025-11-15', end: '2025-11-15' },
        });
    },
    { relay, theme, initial, language },
  );
}

const lastQuery = (page) => page.evaluate(() => window.periodQueries.at(-1));
const expectQuery = (page, since, until) =>
  page.waitForFunction(
    ([since, until]) => {
      const query = window.periodQueries.at(-1);
      return query && query.since === since && query.until === until;
    },
    [since, until],
  );

const getField = (page, name) =>
  page.locator('.view:visible .date-field').filter({
    has: page.getByRole('textbox', { name, exact: true }),
  });
const picker = (page) => page.getByRole('dialog', { name: 'Pick date and time' });
const fieldInput = (field) => field.getByRole('textbox');
const pickerButton = (field) => field.getByRole('button', { name: 'Pick date and time' });
const expectValue = (control, value) =>
  control.evaluate((el, expected) => {
    if (el.value !== expected) throw Error(`Expected ${expected}, got ${el.value}`);
  }, value);
const typeEdge = async (field, value) => {
  await fieldInput(field).fill(value);
  await fieldInput(field).press('Enter');
};
async function capture(page, filename) {
  if (!captures) return;
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(captures, `${filename}.png`) });
}

async function runCase(browser, base, width, theme) {
  const context = await browser.newContext({
    timezoneId: 'America/New_York',
    locale: 'en-US',
    colorScheme: theme,
    viewport: { width, height: 844 },
    isMobile: width === 390,
    hasTouch: width === 390,
    serviceWorkers: 'block',
  });
  try {
    await route(context, base);
    await seed(context, theme);
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(base);
    const from = getField(page, 'From');
    const to = getField(page, 'To');
    const dialog = picker(page);
    const row = (index) => page.locator(`.view:visible [data-note="${fixtures[index].id}"]`);
    const setTime = dialog.getByRole('switch', { name: 'Set time' });
    const fromPicker = pickerButton(from);
    const toPicker = pickerButton(to);
    const done = dialog.getByRole('button', { name: 'Done' });

    await expectQuery(page, fromDay, toDay);
    await Promise.all(fixtures.map((_, index) => row(index).waitFor()));
    assert.equal(await fieldInput(from).getAttribute('placeholder'), 'yyyy/mm/dd hh:mm');
    await expectValue(fieldInput(from), '2025/11/15');
    await expectValue(fieldInput(to), '2025/11/15');
    await typeEdge(from, '2025/11/15 14:05:30');
    await expectQuery(page, fromTime, toDay);
    await row(0).waitFor({ state: 'detached' });
    await row(1).waitFor();
    await row(2).waitFor();
    await capture(page, `${width}-${theme}-field`);
    await assertFullPeriod(fieldInput(from));
    await assertFullPeriod(fieldInput(to));

    await toPicker.click();
    await dialog.waitFor();
    assert.equal(await dialog.locator('.period-edge').textContent(), 'To');
    assert.equal(await setTime.isChecked(), false);
    const bounds = await dialog.boundingBox();
    const anchor = await fieldInput(to).boundingBox();
    assert(bounds && anchor);
    assert.equal(Math.round(bounds.width), width === 390 ? 390 : 280);
    if (width === 390) assert.equal(Math.round(bounds.y + bounds.height), 844);
    else assert.equal(Math.round(bounds.y - anchor.y - anchor.height), 4);
    await capture(page, `${width}-${theme}-date`);
    await setTime.check();
    for (const [name, value] of [
      ['Hours', '14'],
      ['Minutes', '05'],
      ['Seconds', '29'],
    ]) {
      await dialog.getByRole('spinbutton', { name, exact: true }).fill(value);
    }
    await dialog.getByRole('button', { name: 'Increase Seconds' }).click();
    await expectValue(dialog.getByRole('spinbutton', { name: 'Seconds' }), '30');
    await capture(page, `${width}-${theme}-time`);
    await done.click();
    await expectQuery(page, fromTime, toTime);
    await row(1).waitFor();
    await row(2).waitFor({ state: 'detached' });
    await expectValue(fieldInput(to), '2025/11/15 14:05:30');

    await page.reload();
    await expectQuery(page, fromTime, toTime);
    await row(1).waitFor();
    await toPicker.click();
    assert.equal(await setTime.isChecked(), true);
    await expectValue(dialog.getByRole('spinbutton', { name: 'Seconds' }), '30');
    await dialog.getByRole('button', { name: 'Next month' }).click();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await expectValue(fieldInput(to), '2025/11/15 14:05:30');
    assert.equal((await lastQuery(page)).until, toTime);
    await toPicker.click();
    await dialog.getByRole('button', { name: 'Now' }).click();
    await page.mouse.click(2, 2);
    await dialog.waitFor({ state: 'hidden' });
    await expectValue(fieldInput(to), '2025/11/15 14:05:30');
    await fieldInput(to).fill('unfinished');
    await toPicker.click();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await expectValue(fieldInput(to), 'unfinished');
    assert.equal((await lastQuery(page)).until, toTime);
    await typeEdge(to, '2025/11/15 14:05:30');

    await fieldInput(from).focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    assert(await dialog.isVisible());
    await page.keyboard.press('PageUp');
    await page.keyboard.press('PageDown');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    assert.match(await page.locator(':focus').getAttribute('aria-label'), /November 15, 2025/);
    for (let i = 0; i < 12; i += 1) {
      if ((await page.locator(':focus').getAttribute('aria-label')) === 'Seconds') break;
      await page.keyboard.press('Tab');
    }
    assert.equal(await page.locator(':focus').getAttribute('aria-label'), 'Seconds');
    await page.keyboard.press('ArrowDown');
    await expectValue(dialog.getByRole('spinbutton', { name: 'Seconds' }), '29');
    for (let i = 0; i < 6; i += 1) {
      if ((await page.locator(':focus').textContent()) === 'Done') break;
      await page.keyboard.press('Tab');
    }
    assert.equal(await page.locator(':focus').textContent(), 'Done');
    await page.keyboard.press('Enter');
    await dialog.waitFor({ state: 'hidden' });
    await expectValue(fieldInput(from), '2025/11/15 14:05:29');
    await expectValue(fieldInput(to), '2025/11/15 14:05:30');
    await expectQuery(page, fromTime - 1000, toTime);
    await row(0).waitFor();

    await typeEdge(from, '2025/03/09 02:30');
    await from.getByText('This local time does not exist.', { exact: false }).waitFor();
    assert.equal((await lastQuery(page)).since, fromTime - 1000);
    await typeEdge(from, '2025/11/02 01:30');
    await expectQuery(page, Date.UTC(2025, 10, 2, 5, 30), toTime);
    await fromPicker.click();
    await dialog.getByRole('button', { name: 'Clear' }).click();
    await expectQuery(page, undefined, toTime);
    await expectValue(fieldInput(from), '');

    assert.deepEqual(errors, []);
    console.log(`ok period ${browser.browserType().name()} ${width} ${theme}`);
  } finally {
    await context.close();
  }
}

async function route(context, base) {
  await context.route('**/*', (route) =>
    route.request().url().startsWith(`${base}/`) ? route.continue() : route.abort(),
  );
  await context.routeWebSocket('**/*', (socket) => {
    if (socket.url().startsWith(relay)) socket.connectToServer();
    else socket.close();
  });
}

try {
  const base = (await once(server.stdout, 'data'))[0].toString().trim();
  for (const browserType of [chromium, webkit]) {
    if (process.env.PERIOD_BROWSER && browserType.name() !== process.env.PERIOD_BROWSER) continue;
    const browser = await browserType.launch();
    try {
      for (const width of [390, 1440]) {
        await runCase(browser, base, width, 'light');
        if (captures && browserType === chromium) await runCase(browser, base, width, 'dark');
      }
      await checkJapanesePeriod(browser, base, route, seed, capture);
      if (browserType === chromium) {
        const linkFixture = { base, route, seed, expectQuery, boundary };
        await checkPeriodLinks(browser, linkFixture, fixtures[0].pubkey);
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  await stopServer();
  for (const socket of sockets.clients) socket.terminate();
  sockets.close();
  await new Promise((resolve) => relayServer.close(resolve));
}
