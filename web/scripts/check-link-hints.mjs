import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { chromium, webkit } from 'playwright-core';
import {
  checkIdle,
  measureHints,
  probeAnchors,
  seedTimeline,
  timelinePage,
} from './link-hints-fixture.mjs';
import { startRelay } from './react-now-fixture.mjs';

const repo = resolve(import.meta.dirname, '../..');
const output = process.env.LAVA89_HINTS_OUTPUT;
const results = [];
const hints = (page) => page.locator('.link-hint:visible');
const key = (page, value) => page.keyboard.press(value);
const frame = (page) =>
  page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  );
const gone = (page) => page.locator('.link-hints').waitFor({ state: 'detached' });

async function show(page, chord = 'f') {
  await key(page, chord);
  await hints(page).first().waitFor();
}

async function save(page, name) {
  if (!output) return;
  await frame(page);
  await page.screenshot({ path: join(output, `${name}.png`) });
}

async function labelFor(target, tolerance = 26) {
  return target.evaluate((el, max) => {
    const { top, left } = el.getBoundingClientRect();
    const near = [...document.querySelectorAll('.link-hint:not([hidden])')]
      .map((pill) => ({ code: pill.textContent, rect: pill.getBoundingClientRect() }))
      .filter(
        ({ rect }) =>
          Math.abs(rect.top - (top - 2)) <= 1 && Math.abs(rect.left - (left - 2)) <= max,
      )
      .sort((a, b) => Math.abs(a.rect.left - left + 2) - Math.abs(b.rect.left - left + 2));
    return near[0]?.code ?? null;
  }, tolerance);
}

async function activate(target) {
  const code = await labelFor(target);
  assert.ok(code, `missing label for ${target}`);
  for (const letter of code.toLowerCase()) await key(target.page(), letter);
  await gone(target.page());
}

async function docs(page, language, shot) {
  const view = page.locator('.view.docs:visible');
  if (!(await view.count())) await page.locator('.tab[data-view="docs"]').click();
  await view.locator('.ditem[data-page="shortcuts"]').click();
  const title = language === 'en' ? 'Link hints' : 'リンクヒント';
  const section = view.locator('.dpart[data-page="shortcuts"]');
  const heading = section.getByRole('heading', { name: title, exact: true });
  const paragraph = heading.locator('+ p');
  assert.match(await paragraph.textContent(), /Vimium/);
  assert.match(
    await section.textContent(),
    language === 'en' ? /Show link hints, open beside/ : /リンクヒントを表示\(横に開く\)/,
  );
  if (shot) {
    await paragraph.scrollIntoViewIfNeeded();
    await save(page, `docs-${language}`);
  }
}

async function check({ page, errors }, seeded, width, theme, browserName) {
  const shot = browserName === 'chromium' && (width === 1440 || theme === 'light');
  const name = `${width}-${theme}`;
  const timeline = page.locator('[data-pane="a"] .view[data-kind="global"]');
  const own = timeline.locator(`.note[data-note="${seeded.own}"]`);
  const cancel = () => key(page, 'Escape');
  await frame(page);
  const idle = await checkIdle(page);
  await gone(page);
  if (shot) await save(page, `before-${name}`);
  await key(page, 'g');
  await show(page);
  const all = await hints(page).allTextContents();
  const length = all.length <= 14 ? 1 : all.length <= 196 ? 2 : 3;
  assert.equal(new Set(all).size, all.length);
  assert.ok(all.every((label) => new RegExp(`^[SADFJKLEWCMPGH]{${length}}$`).test(label)));
  if (shot) await save(page, `hints-${name}`);
  await key(page, 'q');
  assert.deepEqual(await hints(page).allTextContents(), all, 'nonmatching input is ignored');
  await key(page, 's');
  const subset = all.filter((label) => label.startsWith('S'));
  assert.ok(subset.length > 0 && subset.length < all.length);
  assert.deepEqual(await hints(page).allTextContents(), subset);
  assert.equal(await hints(page).first().locator('span').textContent(), 'S');
  if (shot && width === 1440) await save(page, `narrow-${name}`);
  await key(page, 'Backspace');
  assert.deepEqual(await hints(page).allTextContents(), all);
  await key(page, 'Backspace');
  await gone(page);
  await show(page);
  await key(page, 'f');
  await gone(page);
  await show(page);
  await page.mouse.move(185, 350);
  await page.mouse.wheel(0, 40);
  await gone(page);
  await timeline.evaluate((el) => {
    el.scrollTop = 0;
  });
  await frame(page);
  await show(page);
  await page.mouse.click(1, 1);
  await gone(page);
  await show(page);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await gone(page);
  await show(page);
  const height = page.viewportSize().height;
  await page.setViewportSize({ width: width - 1, height });
  await gone(page);
  await page.setViewportSize({ width, height });
  await frame(page);
  await show(page);
  await key(page, 'Alt+Shift+2');
  await gone(page);
  await key(page, 'Alt+Shift+1');
  await own.waitFor();
  await frame(page);

  const perf = width === 1440 && theme === 'light' ? await measureHints(page) : undefined;
  await show(page, 'Shift+F');
  if (shot && width === 1440) await save(page, `beside-${name}`);
  await activate(own);
  const thread = page.locator('.view[data-kind="thread"]:visible');
  await thread.waitFor();
  assert.equal(await page.locator('.pane').count(), 4, 'Shift+F opened a split');
  assert.equal(await timeline.isVisible(), true, 'the source timeline stayed visible');
  if (shot && width === 1440) await save(page, `opened-beside-${name}`);
  await page.locator('.tab.active[data-view^="thread"] > .x').click();
  await thread.waitFor({ state: 'hidden' });

  await show(page);
  await activate(page.locator('.tab[data-view="compose"]'));
  const field = page.locator('.view[data-kind="compose"] textarea.ctext');
  await field.focus();
  await key(page, 'f');
  await gone(page);
  assert.equal(await field.inputValue(), 'f');
  await field.fill('');
  await page.locator('.tab[data-view="global"]').click();
  await timeline.waitFor();
  await timeline.focus();
  for (const [options, code] of [
    [{ isComposing: true }, 0],
    [{}, 229],
  ]) {
    await timeline.evaluate(
      (el, { options, code }) => {
        const event = new KeyboardEvent('keydown', {
          key: 'f',
          code: 'KeyF',
          bubbles: true,
          ...options,
        });
        Object.defineProperty(event, 'keyCode', { value: code });
        el.dispatchEvent(event);
      },
      { options, code },
    );
    await gone(page);
  }
  await key(page, 'Control+f');
  await gone(page);
  await page.locator('.tab[data-view="media"]').click();
  await key(page, 'f');
  await gone(page);
  await page.locator('.tab[data-view="global~2"]').click();

  await probeAnchors(page);
  await show(page);
  const probes = ['first', 'same-line', 'next-line', 'card', 'inside', 'second-tile', 'third-tile'];
  const control = (id) => page.locator(`[data-probe="${id}"]`);
  const labels = await hints(page).allTextContents();
  const positions = [];
  for (const id of probes) {
    const label = await labelFor(control(id));
    assert.ok(label, `missing label for ${id}`);
    positions.push(labels.indexOf(label));
  }
  assert.equal(
    new Set(positions).size,
    positions.length,
    'one label per target and separate labels for nested controls',
  );
  assert.deepEqual(
    positions,
    positions.toSorted((a, b) => a - b),
    'tile and target reading order',
  );
  for (const id of ['disabled', 'inert', 'aria-hidden', 'covered', 'out-of-tile', 'offscreen'])
    assert.equal(await labelFor(control(id), 0.1), null, `unexpected hint for ${id}`);
  await activate(control('first'));
  assert.equal(await control('first').getAttribute('data-times'), '1');
  assert.equal(await control('first').evaluate((el) => el === document.activeElement), true);
  await page.evaluate(() => document.querySelectorAll('[data-probe]').forEach((el) => el.remove()));

  await page.locator('.acct.out').click();
  await page.locator('[data-f="extension"]:visible').click();
  await page.locator('.acct:not(.out)').waitFor();
  await own.waitFor();
  await own.getByRole('button', { name: /More/ }).click();
  const menu = page.getByRole('menu');
  const pin = menu.getByRole('menuitem', { name: 'Pin', exact: true });
  await pin.waitFor();
  await show(page);
  for (const label of await hints(page).all()) {
    const { x, y } = await label.boundingBox();
    const bounds = await menu.boundingBox();
    assert.ok(
      x >= bounds.x && x < bounds.x + bounds.width && y >= bounds.y && y < bounds.y + bounds.height,
    );
  }
  assert.equal(
    await hints(page).count(),
    await menu.locator('button:enabled:not([aria-disabled="true"])').count(),
  );
  if (shot && width === 1440 && theme === 'light') await save(page, `menu-${name}`);
  await cancel();
  await gone(page);
  assert.equal(await menu.isVisible(), true, 'the first Escape leaves the menu open');
  await show(page);
  await activate(pin);
  const confirm = page.locator('dialog.confirm-sheet[open]');
  await confirm.waitFor();
  await show(page);
  assert.equal(await hints(page).count(), 2, 'only the confirmation controls get hints');
  await activate(confirm.getByRole('button', { name: 'Cancel', exact: true }));
  await confirm.waitFor({ state: 'hidden' });
  await docs(page, 'en', shot && width === 1440 && theme === 'light');
  assert.deepEqual(errors, []);
  results.push({ browser: browserName, width, theme, targets: all.length, idle, perf });
}

if (output) await mkdir(output, { recursive: true });
const fixture = await startRelay(repo, join(repo, 'dist'));
try {
  const seeded = seedTimeline(fixture);
  for (const type of [chromium, webkit]) {
    const browserName = type.name();
    const browser = await type.launch(
      browserName === 'chromium' ? { executablePath: process.env.LAVA89_CHROME } : {},
    );
    try {
      for (const width of [1440, 1024]) {
        for (const theme of ['light', 'dark']) {
          const state = await timelinePage(browser, fixture, seeded, width, theme);
          try {
            await check(state, seeded, width, theme, browserName);
          } catch (error) {
            await save(state.page, `error-${browserName}-${width}-${theme}`);
            throw new Error(`${browserName} ${width}px ${theme}`, { cause: error });
          } finally {
            await state.ctx.close();
          }
        }
      }
      if (browserName === 'chromium') {
        const state = await timelinePage(browser, fixture, seeded, 1440, 'light', 'ja');
        try {
          await docs(state.page, 'ja', Boolean(output));
          for (const locale of ['en', 'ja']) {
            await state.page.goto(`${fixture.base}/${locale}/shortcuts.html`);
            await state.page
              .getByRole('heading', {
                name: locale === 'en' ? 'Link hints' : 'リンクヒント',
                exact: true,
              })
              .waitFor();
          }
        } finally {
          await state.ctx.close();
        }
      }
    } finally {
      await browser.close();
    }
  }
  assert.deepEqual(fixture.wireEvents, [], 'no events were published');
  if (output)
    await writeFile(join(output, 'timings.json'), `${JSON.stringify(results, null, 2)}\n`);
  console.log('ok link hints');
} finally {
  await fixture.close();
}
