// Measure from an actual press to a frame containing the focused note and its Worker answer.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium, webkit } from 'playwright-core';
import {
  actor,
  fixture,
  focus,
  notification,
  parent,
  quote,
  quoted,
  reacted,
  reader,
  reply,
  reposted,
  sign,
  uncached,
} from './open-fast-fixture.mjs';
import { trace } from './open-fast-trace.mjs';
import { bech32, installExtension } from './smoke-visitors.mjs';

const output = process.env.OPEN_FAST_OUT;
const baseline = process.env.OPEN_FAST_BASELINE === '1';
const runs = Number(process.env.OPEN_FAST_RUNS ?? 10);
const sizes = (process.env.OPEN_FAST_SIZES ?? '390,1440').split(',').map(Number);
const modes = (process.env.OPEN_FAST_MODES ?? 'normal,slow,dead').split(',');
const browsers = (process.env.OPEN_FAST_BROWSERS ?? 'chromium,webkit').split(',');
const selected = (
  process.env.OPEN_FAST_CASES ?? 'feed,repost,reaction,quote,notification,deep'
).split(',');
const results = [];
const thread = '.view[data-kind="thread"]:visible';
const layout = (tabs) => ({ type: 'pane', id: 'main', tabs, active: tabs[0] });

const cases = {
  feed: {
    tab: 'global',
    id: focus.id,
    select: (p) =>
      p
        .locator('.view[data-kind="global"]:visible article[data-note="' + focus.id + '"] .text')
        .last(),
  },
  repost: {
    tab: 'global',
    id: reposted.id,
    select: (p) =>
      p
        .locator('.view[data-kind="global"]:visible article[data-note="' + reposted.id + '"] .text')
        .last(),
  },
  quote: {
    tab: 'global',
    id: quoted.id,
    select: (p) =>
      p
        .locator('.view[data-kind="global"]:visible article[data-note="' + quote.id + '"] .quote')
        .first(),
  },
  reaction: {
    tab: 'profile',
    id: reacted.id,
    select: (p) =>
      p
        .locator('.view[data-kind="profile"]:visible article[data-note="' + reacted.id + '"] .text')
        .last(),
  },
  notification: {
    tab: 'notifications',
    id: notification.id,
    select: (p) =>
      p
        .locator(
          '.view[data-kind="notifications"]:visible article[data-note="' +
            notification.id +
            '"] .text',
        )
        .last(),
  },
};
const errors = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function setup(browser, base, relay, size) {
  const context = await browser.newContext({
    viewport: { width: size, height: 900 },
    locale: 'en-US',
    colorScheme: size === 390 ? 'dark' : 'light',
    serviceWorkers: 'block',
  });
  await context.route('**/*', (route) =>
    route
      .request()
      .url()
      .startsWith(base + '/')
      ? route.continue()
      : route.abort(),
  );
  await context.exposeFunction('fixtureSign', (template) => sign(2, template));
  await installExtension(context, relay, reader, errors);
  await context.addInitScript(
    ({ guest, main }) => {
      const put = (key, val) => {
        if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(val));
      };
      put('lkjstr:migration', 'owner-audit-1');
      put('lkjstr:layout:guest', guest);
      put('lkjstr:layout:main', main);
    },
    { guest: layout(['global']), main: layout(['global', 'activity', 'notifications']) },
  );
  await context.addInitScript(trace);
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(base);
  await page.locator('.acct.out').click();
  await page.locator('.view[data-kind="account"]:visible [data-f="extension"]').click();
  await page
    .locator('.view[data-kind="global"]:visible article[data-note="' + focus.id + '"]')
    .waitFor();
  return { context, page };
}
async function runCase(browser, label, width, mode, name) {
  const relay = await fixture(!baseline && name === 'feed' && mode === 'slow');
  let app, context;
  try {
    app = spawn(
      process.execPath,
      [
        'web/scripts/serve.ts',
        '--port=0',
        '--test-relay=' + relay.url,
        ...(process.env.OPEN_FAST_DIST ? ['--dist=' + process.env.OPEN_FAST_DIST] : []),
      ],
      { stdio: ['ignore', 'pipe', 'inherit'] },
    );
    const base = String((await once(app.stdout, 'data'))[0]).trim();
    const ready = await setup(browser, base, relay.url, width);
    context = ready.context;
    const { page } = ready;
    const item = cases[name];
    if (!item) {
      relay.mode('slow');
      const started = Date.now();
      await page.goto(base + '/n/' + bech32('note', uncached.id));
      await page.locator(thread + ' .tskel.focus').waitFor();
      await page.locator(thread + ' .th-focus[data-note="' + uncached.id + '"]').waitFor();
      results.push({ label, width, mode: 'slow', name, ms: Date.now() - started });
      return;
    }
    if (item.tab === 'profile') {
      await page.goto(base + '/p/' + bech32('npub', actor));
      await page.getByRole('tab', { name: 'Reactions', exact: true }).click();
    } else if (item.tab !== 'global')
      await page.locator('.tab[data-view="' + item.tab + '"]').click();
    const target = item.select(page);
    await target.waitFor();
    // Wait for the initial fixture rows to be in the engine before changing the relay.
    await sleep(200);
    relay.mode(mode);
    for (let i = 0; i < runs; i++) {
      await page.evaluate(() => {
        fastTrace.begin();
        fastTrace.arm();
      });
      await target.click();
      if (
        output &&
        i === 0 &&
        mode === 'slow' &&
        ['feed', 'repost'].includes(name) &&
        label === 'chromium'
      ) {
        await page.waitForTimeout(100);
        await page.screenshot({
          path: output + '/' + (baseline ? 'before' : 'after') + '-' + name + '-' + width + '.png',
        });
      }
      await page.locator(thread + ' .th-focus[data-note="' + item.id + '"]').waitFor();
      await page.waitForFunction(() => fastTrace.read().log.some((e) => e.dir === 'paint'));
      await page.waitForFunction(() => {
        const { log } = fastTrace.read();
        const open = log.find((e) => e.dir === 'out' && e.t === 'open' && e.source === 'thread');
        return open && log.some((e) => e.dir === 'in' && e.t === 'rows' && e.sub === open.sub);
      });
      const sample = await page.evaluate(() => fastTrace.read());
      const open = sample.log.find(
        (e) => e.dir === 'out' && e.t === 'open' && e.source === 'thread',
      );
      const first = sample.log.find((e) => e.dir === 'in' && e.sub === open?.sub && e.t === 'rows');
      const paint = sample.log.find((e) => e.dir === 'paint');
      assert.equal(paint.id, item.id);
      assert.equal(paint.skeleton, false);
      results.push({
        label,
        width,
        mode,
        name,
        iteration: i,
        open: open?.at,
        worker: first?.at,
        firstHasFocus: first?.ids?.includes(item.id),
        ms: paint.at,
        trace: sample.log,
      });
      if (!baseline) {
        assert(first?.ids.includes(item.id), 'first Worker rows lack focus');
        if (name === 'feed' && mode === 'slow' && i === 0) {
          const selected = page.locator(thread + ' .th-focus[data-note="' + item.id + '"]');
          const before = (await selected.boundingBox()).y;
          await page.locator(thread + ' article[data-note="' + reply.id + '"]').waitFor();
          await page.locator(thread + ' article[data-note="' + parent.id + '"]').waitFor();
          await page.waitForTimeout(250);
          const after = (await selected.boundingBox()).y;
          assert(
            Math.abs(before - after) <= 2,
            'late context moved the focus: ' + before + ' -> ' + after,
          );
          results.at(-1).context = { before, after };
        }
      }
      // Close only the just-opened thread, revealing the originating tab.
      await page.locator('.tab.active[data-view^="thread"]').last().click({ button: 'middle' });
      await target.waitFor();
    }
    if (!baseline && name === 'feed' && mode === 'dead') {
      await target.click();
      await page.locator(thread + ' .th-focus[data-note="' + item.id + '"]').waitFor();
      await page.waitForTimeout(600);
      await page.reload();
      await page.locator(thread + ' .th-focus[data-note="' + item.id + '"]').waitFor();
      results.at(-1).restored = true;
    }
  } finally {
    await context?.close();
    app?.kill();
    relay.close();
  }
}
if (output) await mkdir(output, { recursive: true });
for (const label of browsers) {
  const browser = await (label === 'webkit' ? webkit : chromium).launch({
    headless: true,
    ...(label === 'chromium' ? { args: ['--no-sandbox', '--disable-background-networking'] } : {}),
  });
  try {
    for (const width of sizes)
      for (const name of selected)
        for (const mode of name === 'deep' ? ['slow'] : modes) {
          try {
            await runCase(browser, label, width, mode, name);
          } catch (e) {
            results.push({ label, width, mode, name, error: String(e) });
            console.error(label, width, mode, name, String(e));
          }
          if (output)
            await writeFile(
              output + '/' + (baseline ? 'baseline' : 'after') + '.json',
              JSON.stringify(results, null, 2),
            );
          const group = results.filter(
            (r) =>
              r.label === label &&
              r.width === width &&
              r.mode === mode &&
              r.name === name &&
              r.ms !== undefined,
          );
          const nums = group.map((r) => r.ms).sort((a, b) => a - b);
          console.log(
            label,
            width,
            mode,
            name,
            group.length,
            nums.length ? nums[Math.floor(nums.length / 2)].toFixed(1) : 'FAIL',
          );
        }
  } finally {
    await browser.close();
  }
}
assert(!results.some((r) => r.error), 'one or more matrix cells failed');
console.log('ok open-fast', results.length);
