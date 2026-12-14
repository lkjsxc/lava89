// iOS keyboard simulation: a fixed layout viewport with a shorter, possibly offset visual viewport.
// Linux WebKit cannot open a native iOS keyboard. These tests check the app's response to its events.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium, devices, webkit } from 'playwright-core';

const shots = process.env.LAVA89_IOS_SHOTS;
const baseline = process.env.LAVA89_IOS_BASELINE === '1';
const server = spawn(process.execPath, [
  fileURLToPath(new URL('./serve.ts', import.meta.url)),
  '--port=0',
  '--test-relay=ws://127.0.0.1:1',
  ...(process.env.LAVA89_IOS_DIST ? [`--dist=${process.env.LAVA89_IOS_DIST}`] : []),
]);
const phone = { ...devices['iPhone 13'], locale: 'en-US' };
const keyboardHeight = phone.viewport.height - 300;
const fieldSelector = {
  post: '.post-layer textarea',
  reply: '.view[data-kind="thread"] .tsay textarea',
  search: '.view[data-kind="search"] .fslot input',
  'tab-search': '.tsearch input',
};

const rects = (page) =>
  page.evaluate(() =>
    Array.from(document.querySelectorAll('.app, .bar, .wm, .pane, .strip, .post-layer')).map(
      (el) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return [x, y, width, height];
      },
    ),
  );

async function state(page, selector) {
  return page
    .locator(selector)
    .first()
    .evaluate((field) => {
      const view = field.closest('.view');
      const bar = field.closest('.compose')?.querySelector('.cbar .btn.primary');
      const box = (el) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, height: r.height, left: r.left, right: r.right };
      };
      return {
        field: box(field),
        send: box(bar),
        scroll: view?.scrollTop ?? 0,
        padding: view?.style.scrollPaddingBottom,
        translate: bar?.parentElement.style.translate,
        editorScroll: field.scrollTop,
        scale: visualViewport.scale,
        page: [scrollX, scrollY],
        focus: field === document.activeElement,
      };
    });
}

async function simulate(page, height, offset = 0) {
  await page.evaluate(
    ([h, y]) => {
      const port = visualViewport;
      Object.defineProperties(port, {
        height: { configurable: true, get: () => h },
        offsetTop: { configurable: true, get: () => y },
      });
      port.dispatchEvent(new Event('resize'));
      port.dispatchEvent(new Event('scroll'));
    },
    [height, offset],
  );
  await page.waitForTimeout(160);
}

// `covered`: the rows the simulated keyboard takes ([top, bottom) of the layout viewport), drawn as a band so a
// still shows what the reader could not see.
async function capture(page, name, covered = []) {
  if (!shots) return;
  await page.evaluate((bands) => {
    for (const [top, bottom] of bands) {
      const band = document.createElement('div');
      band.className = 'smoke-keyboard';
      band.style.cssText = `position:fixed;left:0;right:0;top:${top}px;height:${bottom - top}px;z-index:99999;pointer-events:none;background:repeating-linear-gradient(135deg,#0008 0 8px,#0005 8px 16px)`;
      document.body.append(band);
    }
  }, covered);
  await page.screenshot({ path: `${shots}/${name}.png`, animations: 'disabled', scale: 'css' });
  await page.evaluate(() => {
    for (const band of document.querySelectorAll('.smoke-keyboard')) band.remove();
  });
}

function inView(box, floor, ceiling, name) {
  assert.ok(box && box.height > 0, `${name} has a visible box`);
  assert.ok(
    box.top >= ceiling - 1 && box.bottom <= floor + 1,
    `${name}: ${JSON.stringify(box)} vs ${ceiling}..${floor}`,
  );
}

// Tab search's choices sit under its field: with the keyboard open, a short list is wholly visible and each choice
// takes a tap at its centre; a long list keeps its scrolling box above the keyboard so its last choice can be reached.
async function choicesInView(page, query, floor, ceiling, name, count) {
  await page.locator('.tsearch input').fill(query);
  await page.waitForTimeout(200);
  // A person's Home arrives from the engine after the typed choices; the panel is placed again when it does.
  if (count)
    await page.waitForFunction(
      (n) => document.querySelectorAll('.tsearch .titem').length === n,
      count,
    );
  await page.waitForTimeout(100);
  const seen = await page.evaluate(() => {
    const box = (el) => {
      const r = el.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, height: r.height, left: r.left, right: r.right };
    };
    const list = document.querySelector('.tsearch .tlist');
    list.scrollTop = list.scrollHeight;
    const items = [...list.querySelectorAll('.titem')];
    return {
      list: box(list),
      overflow: list.scrollHeight > list.clientHeight + 1,
      items: items.map((el) => {
        const b = box(el);
        const hit = document.elementFromPoint((b.left + b.right) / 2, (b.top + b.bottom) / 2);
        return { ...b, hit: hit === el || el.contains(hit) };
      }),
    };
  });
  assert.ok(seen.items.length > 0, `${name}: has choices`);
  inView(seen.list, floor, ceiling, `${name} list`);
  const last = seen.items.at(-1);
  inView(last, floor, ceiling, `${name} last choice`);
  assert.ok(last.hit, `${name}: last choice takes a tap`);
  if (!seen.overflow)
    for (const [i, item] of seen.items.entries()) {
      inView(item, floor, ceiling, `${name} choice ${i}`);
      assert.ok(item.hit, `${name}: choice ${i} takes a tap`);
    }
  return seen;
}

async function exercise(page, scene, theme, android) {
  const selector = fieldSelector[scene];
  const field = page.locator(selector).first();
  await field.waitFor();
  await field.blur();
  await page.waitForTimeout(150);
  const before = await state(page, selector);
  const layout = await rects(page);
  await field.focus();
  await page.waitForTimeout(250);
  if (!android && scene === 'post') await capture(page, `${theme}-closed`);
  await simulate(page, keyboardHeight);
  if (!android && scene !== 'tab-search') await capture(page, `${theme}-${scene}`);
  const active = await state(page, selector);
  if (!baseline && !android) {
    assert.deepEqual(await rects(page), layout, `${scene} workspace geometry`);
    assert.equal(active.focus, true, `${scene} focus retained`);
    inView(active.field, keyboardHeight, 0, `${scene} field`);
    if (active.send) {
      inView(active.send, keyboardHeight, 0, `${scene} Send`);
      assert.ok(
        await page.evaluate(
          ({ left, right, top, bottom }) =>
            document
              .elementFromPoint((left + right) / 2, (top + bottom) / 2)
              ?.closest('.cbar .btn.primary') !== null,
          active.send,
        ),
        `${scene} Send hit target`,
      );
    }
    if (scene === 'tab-search') {
      const keyboard = [[keyboardHeight, phone.viewport.height]];
      // Owner Post 231559: the fewer the choices, the more of them hid behind the keyboard.
      for (const [query, count, label] of [
        ['zzz', 2, 'two'],
        ['Aoi', 3, 'three'],
        ['Stats', 4, 'short'],
      ]) {
        const few = await choicesInView(
          page,
          query,
          keyboardHeight,
          0,
          `${label} tab search`,
          count,
        );
        assert.ok(!few.overflow, `${label}: ${few.items.length} choices fit without scrolling`);
        await capture(page, `${theme}-tab-search-${label}`, keyboard);
      }
      const long = await choicesInView(page, '', keyboardHeight, 0, 'long tab search');
      assert.ok(long.overflow, 'the empty query fills more than the visible room');
      await capture(page, `${theme}-tab-search-long`, keyboard);
    }
    assert.equal(active.scale, 1);
    assert.deepEqual(active.page, [0, 0]);
    // Safari can pan the visual viewport without changing the layout viewport. The row still stays visible.
    await simulate(page, keyboardHeight - 36, 36);
    assert.deepEqual(await rects(page), layout, `${scene} offset geometry`);
    const offset = await state(page, selector);
    inView(offset.field, keyboardHeight, 36, `${scene} offset field`);
    if (offset.send) inView(offset.send, keyboardHeight, 36, `${scene} offset Send`);
    if (scene === 'tab-search') {
      await choicesInView(page, 'Stats', keyboardHeight, 36, 'offset short tab search');
      // Safari can pan further to keep a field it focused low on the screen in view: the visible part keeps the
      // keyboard's height and starts 120px down the layout viewport.
      await simulate(page, keyboardHeight, 120);
      await choicesInView(page, 'Check', keyboardHeight + 120, 120, 'panned three tab search', 3);
      await capture(page, `${theme}-tab-search-panned`, [
        [0, 120],
        [keyboardHeight + 120, phone.viewport.height],
      ]);
      await choicesInView(page, '', keyboardHeight + 120, 120, 'panned long tab search');
      await simulate(page, keyboardHeight - 36, 36);
      await page.locator('.tsearch input').fill('');
      await page.waitForTimeout(200);
    }
    assert.deepEqual(offset.page, [0, 0]);
    if (scene === 'post' && theme === 'light') {
      // Also exercise a browser that changes layout viewport units during the keyboard animation.
      await page.setViewportSize({ width: phone.viewport.width, height: keyboardHeight });
      assert.deepEqual(
        await rects(page),
        layout,
        'keyboard layout viewport shrink keeps workspace geometry',
      );
      await page.setViewportSize(phone.viewport);
    }
    if (scene === 'reply') {
      await field.fill(Array.from({ length: 15 }, (_, i) => `Reply line ${i + 1}`).join('\n'));
      await page.waitForTimeout(250);
      const grown = await state(page, selector);
      inView(grown.field, keyboardHeight, 36, 'grown reply field');
      inView(grown.send, keyboardHeight, 36, 'grown reply Send');
      assert.deepEqual(await rects(page), layout, 'growing reply workspace geometry');
      await field.fill('A reply from the phone.');
      await page.waitForTimeout(250);
    }
  } else if (android && scene === 'post') {
    const height = await page
      .locator('.post-layer')
      .evaluate((el) => el.getBoundingClientRect().height);
    assert.equal(height, keyboardHeight, 'Android keeps its viewport-following layer');
    inView(active.send, keyboardHeight, 0, 'Android Send');
  }
  await simulate(page, phone.viewport.height);
  const after = await state(page, selector);
  if (!baseline && !android) {
    assert.deepEqual(await rects(page), layout, `${scene} restored layout`);
    assert.ok(
      Math.abs(after.scroll - before.scroll) <= 1,
      `${scene} scroll restored: ${before.scroll} -> ${after.scroll}`,
    );
    assert.ok(
      Math.abs(after.editorScroll - before.editorScroll) <= 1,
      `${scene} editor scroll restored`,
    );
    assert.equal(after.padding, before.padding, `${scene} inset removed`);
    assert.equal(after.translate, before.translate, `${scene} transform removed`);
    if (scene === 'tab-search')
      assert.deepEqual(after.field, before.field, 'floating search seat restored');
    assert.deepEqual(after.page, [0, 0]);
    assert.equal(after.scale, 1);
  }
  if (shots) console.log(JSON.stringify({ theme, scene, android, before, active, after }));
  await field.blur();
}

async function run(browser, base, theme, android = false) {
  const context = await browser.newContext({
    ...(android ? { ...devices['Pixel 7'], viewport: phone.viewport } : phone),
    locale: 'en-US',
    colorScheme: theme,
    reducedMotion: 'reduce',
  });
  try {
    await context.route('**/*', (route) =>
      route.request().url().startsWith(`${base}/`) ? route.continue() : route.abort(),
    );
    await context.routeWebSocket('**/*', (socket) => socket.close());
    await context.addInitScript((theme) => {
      localStorage.setItem('lkjstr:mock', JSON.stringify({ live: false, threads: true }));
      // Tile tabs on top, as this simulation was measured: its 36px pan of the visual viewport is arbitrary, and with
      // the tabs at the bottom a field at a tile's very top lies inside it (Safari pans to the focused field instead).
      localStorage.setItem(
        'lkjstr:settings',
        JSON.stringify({ theme, language: 'en', tabsAt: 'top' }),
      );
    }, theme);
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    await page.goto(base);
    const home = page.locator('.view[data-kind="home"]');
    await home.locator('.note').first().waitFor();
    const meta = await page.locator('meta[name="viewport"]').getAttribute('content');
    if (android) assert.doesNotMatch(meta, /maximum-scale/);
    else assert.match(meta, /maximum-scale=1/);

    await page.locator('.pane.min .tab').tap();
    await page.locator('.post-layer textarea').fill('A draft from the phone.');
    await exercise(page, 'post', theme, android);
    await page.locator('.post-head button').tap();
    if (android) return;

    await home.locator('.note .acts:not(.ref-acts) > .a-reply:not(.off)').first().tap();
    const reply = page.locator(fieldSelector.reply).first();
    await reply.waitFor();
    await reply.fill('A reply from the phone.');
    await reply.blur();
    await page.waitForTimeout(200);
    // Set a genuine nonzero reading position before focusing.
    await reply.evaluate((el) => {
      const view = el.closest('.view');
      view.scrollTop = Math.min(25, view.scrollHeight - view.clientHeight);
    });
    await exercise(page, 'reply', theme, android);

    await page.locator('.bar [data-tab-search]').tap();
    if (!baseline) await exercise(page, 'tab-search', theme, android);
    await page.locator('.tsearch input').fill('Search');
    await page.keyboard.press('Enter');
    await exercise(page, 'search', theme, android);
  } finally {
    await context.close();
  }
}

try {
  if (shots) await mkdir(shots, { recursive: true });
  const [address] = await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(([code]) => {
      throw new Error(`Server exited ${code}`);
    }),
  ]);
  const base = String(address).trim();
  const safari = await webkit.launch();
  try {
    for (const theme of ['light', 'dark']) await run(safari, base, theme);
  } finally {
    await safari.close();
  }
  if (!baseline) {
    const chrome = await chromium.launch({
      executablePath:
        process.env.LAVA89_CHROME ??
        `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`,
      args: ['--no-sandbox'],
    });
    try {
      await run(chrome, base, 'light', true);
    } finally {
      await chrome.close();
    }
  }
  console.log(
    baseline
      ? 'ok baseline capture (no candidate assertions)'
      : 'ok iOS keyboard overlay (simulated WebKit, Chromium phone unchanged)',
  );
} finally {
  if (server.exitCode === null) {
    server.kill();
    await once(server, 'exit');
  }
}
