// Napplet Home as a discovery page, in the built mock at 390 and 1440: picks ordered by who reacted, each napplet once,
// the signed-out, account-switch and empty states, launching, the person filter and the pasted address.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { browserTmp } from './browser-tmp.ts';

const view = (page) => page.locator('.view[data-kind="napplets"]:visible');
const reactedSection = (page) =>
  view(page).locator('section', {
    has: page.getByRole('heading', { name: 'Reacted to by people you follow' }),
  });
const failures = [];
async function check(label, run) {
  try {
    await run();
    console.log(`ok ${label}`);
  } catch (error) {
    failures.push(label);
    console.error(`FAIL ${label}\n${error}`);
  }
}

async function newPage(browser, base, width, mock = { live: false }) {
  const context = await browser.newContext({
    viewport: { width, height: width === 390 ? 844 : 900 },
    hasTouch: width === 390,
    isMobile: width === 390,
    locale: 'en-US',
    serviceWorkers: 'block',
  });
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === base ? route.continue() : route.abort(),
  );
  await context.routeWebSocket('**/*', (socket) => socket.close());
  await context.addInitScript((m) => localStorage.setItem('lkjstr:mock', JSON.stringify(m)), mock);
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  await page.goto(base);
  await page.waitForSelector(mock.accounts === 'none' ? '.acct.out' : '.note');
  return page;
}

async function openHome(page) {
  await page.keyboard.press('Alt+Shift+N');
  await page.keyboard.type('Napplets');
  await page
    .locator('.ncard > b')
    .getByText(/^Napplets$/)
    .first()
    .click();
  await view(page).locator('.napplets-home, .ngrid, .napplet-note').first().waitFor();
}
const settled = async (page) => {
  await view(page).locator('.napplet-section').first().waitFor();
  await page.waitForFunction(
    () =>
      !document.querySelector(
        '.view[data-kind="napplets"] .napplet-pending, .view[data-kind="napplets"] [aria-busy="true"]',
      ),
  );
};
const people = (page) => view(page).locator('.npeople:not(.ntags) .pkind');

// "A, B +3" counts five reactors, "A, B" two and "A" one.
const reactorCount = (text) => {
  const more = /\+(\d+)$/.exec(text.trim());
  return more ? 2 + Number(more[1]) : text.split(', ').length;
};

async function verifyWidth(browser, base, width) {
  const page = await newPage(browser, base, width);
  await openHome(page);
  await settled(page);
  await check(`${width} picks lead, ordered by how many followed people reacted`, async () => {
    const headings = await view(page).locator('h2.napplet-section').allTextContents();
    assert.equal(headings[0], 'Reacted to by people you follow');
    const lines = await reactedSection(page).locator('.napplet-reactors .clip').allTextContents();
    assert.ok(lines.length >= 4, 'several reacted picks');
    const counts = lines.map(reactorCount);
    assert.deepEqual(
      counts,
      [...counts].sort((a, b) => b - a),
    );
    assert.ok((await reactedSection(page).locator('.napplet-faces .av').count()) >= lines.length);
  });
  await check(`${width} each napplet appears once`, async () => {
    const refs = await view(page)
      .locator('.napplet-card[data-ref]')
      .evaluateAll((cards) => cards.map((c) => c.dataset.ref));
    assert.equal(new Set(refs).size, refs.length, 'no repeated napplet');
    const titles = await view(page).locator('.napplet-pick b').allTextContents();
    assert.equal(new Set(titles).size, titles.length, 'no repeated title');
    const sections = await view(page).locator('h2.napplet-section').allTextContents();
    assert.ok(sections.includes('All napplets'));
  });
  await check(`${width} the page does not scroll sideways`, async () => {
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false,
    );
    assert.equal(await view(page).evaluate((el) => el.scrollWidth > el.clientWidth), false);
  });
  await check(`${width} person filter narrows to one publisher and back`, async () => {
    const all = await view(page).locator('.napplet-card').count();
    await people(page).nth(2).click();
    await view(page).locator('.npeople:not(.ntags) .pkind.on').waitFor();
    assert.ok((await view(page).locator('.napplet-card').count()) < all);
    await people(page).first().click();
    assert.equal(await view(page).locator('.napplet-card').count(), all);
  });
  await check(`${width} tag filter narrows and clears`, async () => {
    const all = await view(page).locator('.napplet-card').count();
    await view(page).locator('.ntags .pkind').nth(1).click();
    assert.ok((await view(page).locator('.napplet-card').count()) < all);
    await view(page).locator('.ntags .pkind').first().click();
    assert.equal(await view(page).locator('.napplet-card').count(), all);
  });
  await check(`${width} search narrows and nothing matching says so`, async () => {
    const search = view(page).locator('input[type=search]').first();
    await search.fill('zzzzzz');
    await view(page).getByText('Nothing matches.').waitFor();
    await search.fill('');
    await view(page).locator('.napplet-card').first().waitFor();
  });
  await check(`${width} a featured band of three leads, each with Open and About`, async () => {
    const band = reactedSection(page).locator('.nfeature > .napplet-card');
    assert.equal(await band.count(), 3);
    for (let i = 0; i < 3; i++) {
      const card = band.nth(i);
      assert.ok(await card.locator('.btn.primary').isVisible(), 'Open is shown');
      assert.ok(
        await card.locator('.napplet-reactors .av').first().isVisible(),
        'who reacted is shown',
      );
      assert.ok(await card.locator('.napplet-desc').isVisible(), 'what it is for is shown');
    }
    const big = (await band.first().boundingBox()).height;
    const small = (await view(page).locator('.napplet-dense .napplet-card').first().boundingBox())
      .height;
    assert.ok(big > small, 'featured cards are larger than grid cards');
  });
  await check(`${width} every entry has an Open button; no raw key shows`, async () => {
    const cards = await view(page).locator('.napplet-card:not(.napplet-pending)').count();
    assert.equal(await view(page).locator('.napplet-actions .btn.primary').count(), cards);
    assert.equal(
      await view(page)
        .locator('.napplet-card')
        .filter({ hasText: /[0-9a-f]{20}/ })
        .count(),
      0,
    );
  });
  await check(`${width} See all filters the page to one section and Back returns`, async () => {
    const before = await view(page).locator('h2.napplet-section').count();
    await view(page).locator('.napplet-head .napplet-all').last().click();
    assert.equal(await view(page).locator('h2.napplet-section').count(), 1);
    assert.equal(await view(page).locator('.napplet-all').innerText(), 'Back');
    await view(page).locator('.napplet-all').click();
    assert.equal(await view(page).locator('h2.napplet-section').count(), before);
  });
  await check(`${width} Open launches the napplet`, async () => {
    await reactedSection(page).locator('.napplet-actions .btn.primary').first().click();
    await page.locator('.view[data-kind="napplet"]:visible').waitFor();
  });
  const again = await newPage(browser, base, width);
  await openHome(again);
  await settled(again);
  await check(`${width} pasted address opens a napplet tab, a bad one is refused`, async () => {
    const field = view(again).locator('.napplet-open input');
    await field.fill('not an address');
    await view(again).locator('.napplet-open .btn').click();
    assert.equal(await field.evaluate((el) => el.validity.customError), true);
    await field.fill(`naddr1${'q'.repeat(60)}`);
    await view(again).locator('.napplet-open .btn').click();
    await again.locator('.view[data-kind="napplet"]:visible').waitFor();
  });
  const switching = await newPage(browser, base, width);
  await openHome(switching);
  await settled(switching);
  await check(`${width} switching account redraws the picks for the new account`, async () => {
    assert.ok((await reactedSection(switching).locator('.napplet-card').count()) >= 4);
    await switching.keyboard.press('Alt+Shift+N');
    await switching.keyboard.type('Accounts');
    await switching
      .locator('.ncard > b')
      .getByText(/^Accounts$/)
      .first()
      .click();
    await switching
      .locator('.view[data-kind="account"]:visible [data-f="use"]:not([aria-current])')
      .first()
      .click();
    await switching.keyboard.press('Alt+Shift+N');
    await switching.keyboard.type('Napplets');
    await switching
      .locator('.ncard > b')
      .getByText(/^Napplets$/)
      .first()
      .click();
    await settled(switching);
    // The second account follows two people whose napplets nobody reacted to: no picks, their napplets below.
    await reactedSection(switching).getByText('No reactions from people you follow yet.').waitFor();
    assert.equal(
      await switching.locator('.view[data-kind="napplets"]:visible .napplet-reactors').count(),
      0,
    );
    const sections = await view(switching).locator('h2.napplet-section').allTextContents();
    assert.ok(sections.includes('By people you follow'));
  });
  const signedOut = await newPage(browser, base, width, { live: false, accounts: 'none' });
  await openHome(signedOut);
  await check(`${width} signed out says so in place of the picks`, async () => {
    await view(signedOut).getByText('Sign in to see what people you follow react to.').waitFor();
    assert.ok((await view(signedOut).locator('.napplet-card').count()) > 0, 'lava89 napplets stay');
  });
}

process.env.TMPDIR = browserTmp(process.env.TMPDIR ?? tmpdir());
const server = spawn(
  process.execPath,
  [
    fileURLToPath(new URL('./serve.ts', import.meta.url)),
    '--port=0',
    '--test-relay=ws://127.0.0.1:1',
  ],
  { stdio: ['ignore', 'pipe', 'inherit'] },
);
const exited = once(server, 'close');
let browser;
try {
  const base = await Promise.race([
    once(server.stdout, 'data').then(([data]) => String(data).trim()),
    exited.then(([code]) => assert.fail(`mock server exited ${code}`)),
  ]);
  browser = await chromium.launch({
    executablePath: process.env.LAVA89_CHROME,
    args: ['--no-sandbox'],
  });
  for (const width of [390, 1440]) await verifyWidth(browser, base, width);
} finally {
  try {
    await browser?.close();
  } finally {
    if (server.exitCode === null) server.kill();
    await exited;
  }
}
if (failures.length) {
  console.error(`${failures.length} failed`);
  process.exit(1);
}
console.log('ok napplet discovery');
