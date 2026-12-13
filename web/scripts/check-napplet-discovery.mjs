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
  await context.addInitScript((m) => {
    if (window.top !== window) return;
    localStorage.setItem('lkjstr:mock', JSON.stringify(m));
    const tile = { type: 'pane', id: 'discovery', active: 'home', tabs: ['home'] };
    localStorage.setItem('lkjstr:layout:main', JSON.stringify(tile));
  }, mock);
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
  await view(page).locator('.napplet-tools').waitFor();
}
const settled = async (page) => {
  await view(page).locator('.napplet-section').first().waitFor();
  await view(page).locator('.napplet-post b').first().waitFor();
  await view(page)
    .getByText('Asking relays…', { exact: true })
    .first()
    .waitFor({ state: 'hidden' });
};
const people = (page) => view(page).locator('.npeople:not(.ntags) .pkind');
const shownRows = (page) => view(page).locator('.event-collection > .note');
const rowIds = (page) => shownRows(page).evaluateAll((rows) => rows.map((row) => row.dataset.note));
const allSection = (page) =>
  view(page).locator('section', {
    has: page.getByRole('heading', { name: 'All napplets', exact: true }),
  });

// "A, B +3" counts five reactors, "A, B" two and "A" one.
const reactorCount = (text) => {
  const more = /\+(\d+)$/.exec(text.trim());
  return more ? 2 + Number(more[1]) : text.split(', ').length;
};

async function verifyWidth(browser, base, width) {
  const page = await newPage(browser, base, width);
  await openHome(page);
  await settled(page);
  await view(page).getByRole('heading', { name: 'By people you follow', exact: true }).waitFor();
  await settled(page);
  await check(`${width} picks lead, ordered by how many followed people reacted`, async () => {
    const headings = await view(page).locator('h2.napplet-section').allTextContents();
    assert.equal(headings[0], 'Reacted to by people you follow');
    const lines = await reactedSection(page).locator('.napplet-reactors .clip').allTextContents();
    assert.ok(lines.length >= 3, 'several reacted picks');
    const counts = lines.map(reactorCount);
    assert.deepEqual(
      counts,
      [...counts].sort((a, b) => b - a),
    );
    assert.ok((await reactedSection(page).locator('.napplet-faces .av').count()) >= lines.length);
  });
  await check(`${width} each napplet appears once`, async () => {
    const refs = await view(page)
      .locator('.event-collection > .note')
      .evaluateAll((rows) => rows.map((row) => row.dataset.note));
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
    const all = await rowIds(page);
    await people(page).nth(2).click();
    await view(page).locator('.npeople:not(.ntags) .pkind.on').waitFor();
    await settled(page);
    assert.notDeepEqual(await rowIds(page), all);
    await people(page).first().click();
    await settled(page);
    assert.deepEqual(await rowIds(page), all);
  });
  await check(`${width} tag filter narrows and clears`, async () => {
    const all = await rowIds(page);
    await view(page).locator('.ntags .pkind').getByText('design', { exact: true }).click();
    await settled(page);
    assert.notDeepEqual(await rowIds(page), all);
    await view(page).locator('.ntags .pkind').first().click();
    await settled(page);
    assert.deepEqual(await rowIds(page), all);
  });
  await check(`${width} search narrows and nothing matching says so`, async () => {
    const search = view(page).locator('input[type=search]').first();
    await search.fill('zzzzzz');
    await view(page).getByText('Nothing here.').waitFor();
    await search.fill('');
    await settled(page);
  });
  await check(`${width} picks use the shared post and collection`, async () => {
    const section = reactedSection(page);
    const rows = section.locator('.event-collection > .note');
    const count = await rows.count();
    assert.ok(count >= 3 && count <= (width === 390 ? 3 : 6));
    const layout = section.locator('.event-collection');
    assert.equal(
      await layout.evaluate((node) => getComputedStyle(node).display),
      width === 390 ? 'block' : 'grid',
    );
    for (const row of await rows.all()) {
      assert.ok(await row.locator('.napplet-post > .btn').isVisible());
      assert.ok(await row.locator('.napplet-reactors .av').first().isVisible());
      assert.ok(await row.locator('.napplet-desc').isVisible());
    }
  });
  await check(`${width} every entry has an Open button; no raw key shows`, async () => {
    const cards = await view(page).locator('.event-collection > .note').count();
    assert.equal(await view(page).locator('.napplet-post > .btn').count(), cards);
    assert.equal(
      await view(page)
        .locator('.event-collection > .note')
        .filter({ hasText: /[0-9a-f]{20}/ })
        .count(),
      0,
    );
  });
  await check(`${width} See all filters the page to one section and Back returns`, async () => {
    const before = await view(page).locator('h2.napplet-section').count();
    // A section that already shows every napplet it holds has no See all: the mock's All napplets holds two.
    assert.ok((await allSection(page).locator('.event-collection > .note').count()) < 3);
    assert.equal(await allSection(page).locator('.napplet-all').isHidden(), true);
    // The picks hold more than the preview at 390 and at 1440.
    await reactedSection(page).getByRole('button', { name: 'See all', exact: true }).click();
    assert.equal(await view(page).locator('h2.napplet-section').count(), 1);
    assert.equal(await view(page).locator('.napplet-all').innerText(), 'Back');
    await view(page).locator('.napplet-all').click();
    assert.equal(await view(page).locator('h2.napplet-section').count(), before);
  });
  await check(`${width} Open launches the napplet`, async () => {
    await reactedSection(page).locator('.napplet-post > .btn').first().click();
    await page.locator('.view[data-kind="napplet"]:visible').waitFor();
  });
  const again = await newPage(browser, base, width);
  await openHome(again);
  await settled(again);
  await check(
    `${width} Napplet Home has no address field; New tab opens a pasted link`,
    async () => {
      // Owner, 2026-12-13 Post 244285: the address field left Napplet Home; New tab takes the link.
      assert.equal(await view(again).locator('input').count(), 1);
      await again.keyboard.press('Alt+Shift+N');
      const field = again.locator('.view[data-kind="new"]:visible input[type="search"]');
      await field.fill(`https://lava89.lkjsxc.com/open/naddr1${'q'.repeat(60)}`);
      await field.press('Enter');
      await again.locator('.view[data-kind="napplet"]:visible').waitFor();
    },
  );
  const switching = await newPage(browser, base, width);
  await openHome(switching);
  await settled(switching);
  await check(`${width} switching account redraws the picks for the new account`, async () => {
    assert.ok((await reactedSection(switching).locator('.event-collection > .note').count()) >= 3);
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
    await shownRows(signedOut).first().waitFor();
  });
}

process.env.TMPDIR = browserTmp(process.env.TMPDIR ?? tmpdir());
const server = spawn(
  process.execPath,
  [
    fileURLToPath(new URL('./serve.ts', import.meta.url)),
    '--port=0',
    '--test-relay=ws://127.0.0.1:1',
    ...(process.env.LKJSTR_SMOKE_DIST ? [`--dist=${process.env.LKJSTR_SMOKE_DIST}`] : []),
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
