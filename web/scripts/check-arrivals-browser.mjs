// How new posts enter a list, in a real browser on the mock engine's own arrivals (docs/design.md, Lists).
// node scripts/build.ts && node scripts/check-arrivals-browser.mjs [--shots=DIR] [--dist=DIR] [--only=CASE]
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chromium } from 'playwright-core';

const shots = process.argv.find((a) => a.startsWith('--shots='))?.slice(8);
const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7);
const dist = process.argv.filter((a) => a.startsWith('--dist='));
const server = spawn(process.execPath, ['scripts/serve.ts', '--port=0', ...dist], {
  stdio: 'pipe',
});
let browser;

/** Records every frame: the scroll, the pill, and where the watched row is. */
const record = (view, key) =>
  view.evaluate((el, key) => {
    const log = [];
    window.stopLog = () => ((window.stopped = true), log);
    window.stopped = false;
    const frame = () => {
      if (window.stopped) return;
      const row = el.querySelector(`.list > [data-key="${CSS.escape(key)}"]`);
      log.push({
        top: row ? row.getBoundingClientRect().top - el.getBoundingClientRect().top : null,
        scroll: el.scrollTop,
        rows: el.querySelectorAll('.list > .note').length,
        first: el.querySelector('.list > .note')?.dataset.key,
        pill: !el.querySelector('.fresh').hidden,
      });
      requestAnimationFrame(frame);
    };
    frame();
  }, key);
const stop = (page) => page.evaluate(() => window.stopLog());
const steps = (log) => log.slice(1).map((s, i) => Math.abs(s.top - log[i].top));

/** Opens the emoji picker of a note, types in it, and lets posts land for longer than the list waits for a hand. */
const pick = async (page, view, key) => {
  const row = view.locator(`[data-key="${key}"]`);
  await row.locator('.acts > .a-smile').click();
  const picker = page.locator('.epick');
  await picker.waitFor();
  await picker.locator('input').fill('cat');
  await record(view, key);
  await page.waitForTimeout(4500);
  const log = await stop(page);
  assert.equal(await picker.count(), 1, 'the picker closed');
  assert.equal(await picker.locator('input').inputValue(), 'cat', 'the typed word is gone');
  assert(Math.max(...steps(log)) <= 1.5, 'rows moved under an open picker');
  assert(log.at(-1).pill, 'nothing arrived while it was open');
};

const cases = {
  async idle({ page, view, key }) {
    await record(view, key);
    await page.waitForTimeout(3500);
    const log = await stop(page);
    assert(log.at(-1).first !== log[0].first, 'nothing arrived');
    assert(log.at(-1).scroll < 8, 'an idle list left its top');
    // A slide takes several frames for each arrival; a list that snaps takes one.
    const arrivals = new Set(log.map((f) => f.first)).size - 1;
    const moving = steps(log).filter((px) => px > 0.5).length;
    assert(
      moving >= arrivals * 3,
      `rows snapped: ${moving} moving frames for ${arrivals} arrivals`,
    );
  },
  async cursor({ page, view, key, box }) {
    await page.mouse.move(box.x + 60, box.y + 200);
    await record(view, key);
    for (let i = 0; i < 12; i++) {
      await page.mouse.move(box.x + 60 + (i % 2) * 20, box.y + 200);
      await page.waitForTimeout(250);
    }
    const log = await stop(page);
    assert(
      Math.max(...steps(log)) <= 1.5,
      `rows moved under the cursor: ${Math.max(...steps(log))}`,
    );
    assert(log.at(-1).pill, 'the pill does not count what waits');
    await view.evaluate(
      (el) =>
        new Promise((done, fail) => {
          const t = setTimeout(() => fail(Error('did not go back to the top')), 6000);
          const look = () =>
            el.scrollTop < 8 ? (clearTimeout(t), done()) : requestAnimationFrame(look);
          look();
        }),
    );
  },
  async picker({ page, view, key }) {
    await pick(page, view, key);
  },
  /** The same with the list scrolled: here the list writes its own scroll as posts land above (Post 435251). */
  async 'picker-down'({ page, view }) {
    await view.evaluate((el) => el.scrollTo(0, 900));
    await page.waitForTimeout(500);
    const key = await view.evaluate((el) => {
      const from = el.getBoundingClientRect().top + 80;
      const rows = [...el.querySelectorAll('.list > .note:not(.hid)')];
      return rows.find((r) => r.getBoundingClientRect().top > from).dataset.key;
    });
    await pick(page, view, key);
  },
  async away({ page, view, box }) {
    await page.mouse.move(box.x + 60, box.y + 200);
    await page.waitForTimeout(1500);
    await page.mouse.wheel(0, 900);
    await page.waitForTimeout(500);
    const key = await view.evaluate((el) => {
      const top = el.getBoundingClientRect().top;
      const rows = [...el.querySelectorAll('.list > .note')];
      return rows.find((r) => r.getBoundingClientRect().top > top).dataset.key;
    });
    await record(view, key);
    await page.waitForTimeout(4500);
    const log = await stop(page);
    assert(Math.max(...steps(log)) <= 1.5, `the reading place moved: ${Math.max(...steps(log))}`);
    assert(log.at(-1).scroll > 300, 'the reader was taken back to the top');
  },
};

const run = async (base, width, name) => {
  const context = await browser.newContext({
    viewport: { width, height: 844 },
    locale: 'en-US',
    serviceWorkers: 'block',
  });
  try {
    await context.route('**/*', async (route) => {
      const url = route.request().url();
      if (!url.startsWith(base)) return route.fulfill({ status: 204 });
      if (!/worker|engine/.test(url) || !url.endsWith('.js')) return route.continue();
      // The mock's beat is 2.6 s and every third one is a post: here a post comes about every second.
      const response = await route.fetch();
      const fast =
        'const every=self.setInterval;self.setInterval=(f,ms,...a)=>every(f,ms===2600?330:ms,...a);';
      await route.fulfill({ response, body: fast + (await response.text()) });
    });
    await context.addInitScript(() => {
      const put = (k, v) => localStorage.setItem(`lkjstr:${k}`, JSON.stringify(v));
      put('mock', { live: true });
      put('layout:main', { type: 'pane', id: 'arrivals', tabs: ['home'], active: 'home' });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    await page.goto(base);
    const view = page.locator('.view[data-kind="home"]:visible');
    await view.locator('.list > .note').nth(3).waitFor();
    await page.waitForTimeout(400);
    const key = await view.locator('.list > .note').nth(1).getAttribute('data-key');
    await cases[name]({ page, view, key, box: await view.boundingBox() });
    if (shots) await page.screenshot({ path: `${shots}/${name}-${width}.png` });
    console.log(`ok ${name} ${width}`);
    return [];
  } catch (error) {
    if (shots)
      await context.pages()[0]?.screenshot({ path: `${shots}/${name}-${width}-failed.png` });
    return [`${name} ${width}: ${String(error.message).split('\n')[0]}`];
  } finally {
    await context.close();
  }
};
try {
  const [data] = await once(server.stdout, 'data');
  const base = String(data).trim();
  browser = await chromium.launch({
    args: ['--no-sandbox'],
    ...(process.env.LAVA89_CHROME ? { executablePath: process.env.LAVA89_CHROME } : {}),
  });
  const all = [390, 1440].flatMap((width) =>
    Object.keys(cases)
      .filter((name) => !only || name === only)
      .map((name) => run(base, width, name)),
  );
  assert.deepEqual((await Promise.all(all)).flat(), []);
  console.log('ok arrivals browser');
} finally {
  await browser?.close();
  if (server.exitCode === null) server.kill(), await once(server, 'exit');
}
process.exit(0);
