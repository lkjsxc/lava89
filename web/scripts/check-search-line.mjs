// The search line in real Chromium on the mock engine: chips, exclusion, notices, the panel and old links.
// LAVA89_SEARCH_SHOTS=DIR also writes pictures; LAVA89_SEARCH_WAIT=MS shortens the loading waits.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { PEOPLE } from '../src/engine/mock/people.ts';

const shots = process.env.LAVA89_SEARCH_SHOTS;
const WAIT = Number(process.env.LAVA89_SEARCH_WAIT ?? 30_000);
const PAGES = 4; // at once
const chrome =
  process.env.LAVA89_CHROME ??
  `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`;
const [first, second] = PEOPLE.filter((p) => p.handle !== 'me').slice(1, 3);
const view = '.view[data-kind="search"]:visible';
const field = (page) => page.locator(`${view} .searchbar input[type=search]`);
const chips = (page) => page.locator(`${view} .schip`);
const words = async (page) =>
  (await chips(page).allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').trim());
const authors = (page) =>
  page
    .locator(`${view} .note .nhead .name`)
    .evaluateAll((all) => [...new Set(all.map((x) => x.textContent))]);
const search = async (page, line) => {
  await field(page).fill(line);
  await field(page).press('Enter');
};
const menu = (page, name) => page.getByRole('menuitem', { name, exact: true }).click();
const until = async (what, test) => {
  const end = Date.now() + WAIT;
  for (;;) {
    if (await test()) return;
    if (Date.now() > end) assert.fail(`never: ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
};
const settled = (page) =>
  page.locator(`${view} .note, ${view} .person, ${view} .fstate:not(:empty)`).first().waitFor();

async function exclusion(page, snap) {
  const name = first.author.name;
  await search(page, `from:${first.handle},${second.handle}`);
  await until('both people', async () => (await authors(page)).length === 2);
  await search(page, `from:${first.handle},${second.handle} -from:${first.author.npub}`);
  await until('one left', async () => (await authors(page)).length === 1);
  assert.ok(!(await authors(page)).includes(name), 'an excluded person is still listed');
  assert.equal(await page.locator(`${view} .schip .av`).count(), 3);
  assert.ok((await words(page))[1].includes(name), 'an npub is not shown as a name');
  await snap('exclude');
  // The same chip pressed: only this person, then gone; the rest of the line stays as typed.
  await chips(page).nth(1).click();
  await menu(page, 'Show only this');
  assert.equal(
    await field(page).inputValue(),
    `from:${first.handle},${second.handle} from:${first.author.npub}`,
  );
  await until('both again', async () => (await authors(page)).length === 2);
  await chips(page).nth(1).click();
  await menu(page, 'Remove this condition');
  assert.equal(await field(page).inputValue(), `from:${first.handle},${second.handle}`);
  assert.equal(await chips(page).count(), 1);
}

async function notices(page, snap) {
  const notice = page.locator(`${view} .snotice`);
  await field(page).fill('');
  await field(page).pressSequentially('form:');
  assert.ok(await notice.isHidden(), 'an unfinished key is commented on');
  await field(page).pressSequentially('aoi');
  assert.ok(await notice.isHidden(), 'the piece being typed is commented on');
  await field(page).press('Enter');
  await notice.waitFor();
  assert.match(await notice.innerText(), /form: is not a condition/);
  await snap('unknown');
  await notice.getByRole('button').click();
  assert.equal(await field(page).inputValue(), 'from:aoi');
  await notice.waitFor({ state: 'hidden' });
  await search(page, 'has:sound cat');
  assert.match(await notice.innerText(), /has: takes image, video, media, link/);
  assert.deepEqual(await words(page), ['has:sound not used']);
  await search(page, 'from:nobody-at-all');
  await until('nobody', async () => /Nobody called/.test(await notice.innerText()));
  assert.equal(await page.locator(`${view} .note`).count(), 0, 'an unknown name shows notes');
  await search(page, '-has:image');
  await until('newest', async () => /only the newest notes/.test(await notice.innerText()));
  await search(page, 'https://example.com 12:30');
  await notice.waitFor({ state: 'hidden' });
  assert.equal(await chips(page).count(), 0);
}

async function panel(page, snap) {
  await search(page, 'relay');
  await page.locator(`${view} .stoggle`).click();
  const choice = (name) => page.locator(`${view} .spanel`).getByRole('button', { name });
  await choice('replies: any').click();
  await choice('replies: only').click();
  assert.equal(await field(page).inputValue(), 'relay -is:reply');
  await choice('images: any').click();
  await choice('日本語: any').or(choice('Japanese: any')).click();
  await choice('Past 7 days').click();
  assert.equal(await field(page).inputValue(), 'relay -is:reply has:image lang:ja since:7d');
  const person = page
    .locator(`${view} .spanel`)
    .getByRole('textbox', { name: 'Add a name or an npub' });
  await person.fill(`@${second.handle}`);
  await person.press('Enter');
  assert.ok((await field(page).inputValue()).endsWith(` from:${second.handle}`));
  await snap('panel');
  const from = page.locator(`${view} .spanel`).getByRole('textbox', { name: 'From' });
  await from.fill('2026/01/02');
  await from.press('Enter');
  await until('the date', async () =>
    (await field(page).inputValue()).includes('since:2026-01-02'),
  );
  assert.ok(!(await field(page).inputValue()).includes('7d'));
  await choice('replies: left out').click();
  assert.ok(!(await field(page).inputValue()).includes('is:'));
  await page.locator(`${view} .stoggle`).click();
  assert.ok(await page.locator(`${view} .spanel`).isHidden());
  await page.locator(`${view} .stoggle`).click();
  await choice('How to write a search').click();
  await page
    .locator('.pane.cur .view[data-kind="docs"]:visible')
    .getByText('what you wrote in the past 30 days')
    .waitFor();
  await snap('docs');
}

async function sizes(page, width) {
  await search(page, `cat -has:image from:${first.author.npub} ${'-is:repost lang:ja since:7d'}`);
  await until('five chips', async () => (await chips(page).count()) === 5);
  const wide = await page
    .locator(`${view} .searchbar`)
    .evaluate((el) => el.scrollWidth - el.clientWidth);
  const [bar, whole] = await page
    .locator(view)
    .evaluate((el) => [el.querySelector('.searchbar').offsetWidth, el.clientWidth]);
  assert.ok(bar > whole * 0.85, `the row is ${bar}px of ${whole}px`);
  assert.ok(wide <= 0, `the row is ${wide}px too wide at ${width}`);
  if (width > 600) return;
  for (const box of await chips(page).evaluateAll((all) => all.map((x) => x.offsetHeight)))
    assert.ok(box >= 36, `a chip is ${box}px high on a phone`);
}

const server = spawn(
  process.execPath,
  [fileURLToPath(new URL('./serve.ts', import.meta.url)), '--port=0'],
  { stdio: ['ignore', 'pipe', 'inherit'] },
);
const exited = once(server, 'exit');
try {
  const base = await Promise.race([
    once(server.stdout, 'data').then(([chunk]) => String(chunk).trim()),
    exited.then(([code]) => assert.fail(`server exited ${code}`)),
  ]);
  if (shots) await mkdir(shots, { recursive: true });
  const browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] });
  let ran = 0;
  const jobs = [];
  const open = (o, run) => jobs.push(() => visit(o, run));
  const visit = async ({ width, lang = 'en', theme = 'light', path }, run) => {
    const phone = width < 600;
    const context = await browser.newContext({
      viewport: { width, height: phone ? 844 : 900 },
      isMobile: phone,
      hasTouch: phone,
      serviceWorkers: 'block',
    });
    try {
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.setDefaultTimeout(WAIT);
      await context.route('**/*', (route) =>
        route.request().url().startsWith(`${base}/`) ? route.continue() : route.abort(),
      );
      await context.addInitScript(
        ([language, theme]) => {
          localStorage.setItem('lkjstr:mock', JSON.stringify({ live: false }));
          localStorage.setItem('lkjstr:settings', JSON.stringify({ language, theme }));
        },
        [lang, theme],
      );
      await page.goto(base + path);
      await field(page).waitFor();
      await settled(page);
      const snap = (name) =>
        shots && page.screenshot({ path: join(shots, `${name}-${width}-${lang}-${theme}.png`) });
      await run(page, snap);
      assert.deepEqual(errors, []);
      ran++;
    } catch (error) {
      const [page] = context.pages();
      if (shots) await page?.screenshot({ path: join(shots, `failed-${width}.png`) });
      console.error(`failed at ${width}px ${path}\n${String(error.message).slice(0, 600)}`);
      throw error;
    } finally {
      await context.close();
    }
  };
  try {
    for (const width of [390, 1440]) {
      const path = '/t/search?q=relay';
      for (const scene of [exclusion, notices, panel, (page) => sizes(page, width)])
        open({ width, path }, scene);
      // A link from before the query line: its switches, media, dates and people are now in the line.
      const old = `/t/search?q=relay&replies=0&reposts=0&media=none&from=2026-01-02&author=${first.handle}`;
      open({ width, path: old }, async (page) =>
        assert.equal(
          await field(page).inputValue(),
          `relay from:${first.handle} since:2026-01-02 -is:reply -is:repost -has:media`,
        ),
      );
    }
    if (shots)
      for (const width of [390, 1440])
        for (const [lang, theme] of [
          ['ja', 'light'],
          ['ja', 'dark'],
          ['en', 'dark'],
        ]) {
          const line = `-from:${first.author.npub} from:follows -has:video -is:repost lang:ja since:30d`;
          open(
            { width, lang, theme, path: `/t/search?q=${encodeURIComponent(line)}` },
            async (page, snap) => {
              await page.waitForTimeout(800);
              await snap('line');
              await page.locator(`${view} .stoggle`).click();
              await snap('open');
              await page.locator(`${view} .stoggle`).click();
              await chips(page).nth(1).click();
              await snap('menu');
            },
          );
        }
    await Promise.all(
      Array.from({ length: PAGES }, async () => {
        for (let job = jobs.shift(); job; job = jobs.shift()) await job();
      }),
    );
  } finally {
    await browser.close();
  }
  console.log(`ok search line ${ran}`);
} finally {
  server.kill();
}
