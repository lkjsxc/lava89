// Phone bar at the bottom (owner, 2026-12-02): default, switchable both ways in Settings, kept through a reload,
// clear of a simulated home-indicator inset and of the collapsed Post bar, every control 44px and working. Tile tab
// bars follow it to the bottom unless set apart (owner, Post 258471); wider screens keep both on top by default.
// Chromium emulates the inset (Emulation.setSafeAreaInsetsOverride); set LAVA89_BAR_SHOTS=dir to write captures.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const INSET = 34;
const shots = process.env.LAVA89_BAR_SHOTS;
const chrome =
  process.env.LAVA89_CHROME ??
  `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`;
const server = spawn(process.execPath, [
  fileURLToPath(new URL('./serve.ts', import.meta.url)),
  '--port=0',
  '--test-relay=ws://127.0.0.1:1',
]);

const stored = (page) => page.evaluate(() => localStorage.getItem('lkjstr:settings'));
const rect = (page, sel) =>
  page
    .locator(sel)
    .first()
    .evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height, b: r.bottom, r: r.right };
    });
const barAt = (page) =>
  page.evaluate(() => ({
    bottom: document.querySelector('.app')?.classList.contains('bar-bottom'),
    tabs: document.querySelector('.app')?.classList.contains('tabs-bottom'),
    top: document.querySelector('.bar')?.getBoundingClientRect().top,
    inner: innerHeight,
  }));

async function controls(page, size) {
  // Every visible control of the bar is at least 44px each way, inside the inset, and what a touch at its centre hits.
  const found = await page.evaluate((inset) => {
    const bar = document.querySelector('.bar');
    const view = bar.getBoundingClientRect();
    return [...bar.querySelectorAll('button')]
      .filter((b) => b.checkVisibility() && !b.closest('[hidden]'))
      .map((b) => {
        const r = b.getBoundingClientRect();
        const strip = b.closest('lava89-spaces')?.getBoundingClientRect();
        const clipped = strip && (r.left < strip.left - 1 || r.right > strip.right + 1);
        const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return {
          name: b.className || b.textContent,
          w: r.width,
          h: r.height,
          clipped: !!clipped,
          reaches: !clipped && (hit === b || b.contains(hit)),
          inside: r.bottom <= innerHeight - inset + 0.5 && r.top >= view.top - 0.5,
        };
      });
  }, INSET);
  assert.ok(found.length >= 6, `${size}: bar controls ${found.length}`);
  for (const c of found.filter((c) => !c.clipped)) {
    assert.ok(c.w >= 44 && c.h >= 44, `${size}: ${c.name} is ${c.w}x${c.h}`);
    assert.ok(c.reaches, `${size}: ${c.name} is covered`);
    assert.ok(c.inside, `${size}: ${c.name} is outside the bar or in the inset`);
  }
}

async function run(browser, base, [width, height]) {
  const size = `${width}x${height}`;
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    locale: 'en-US',
  });
  try {
    await context.route('**/*', (r) =>
      r.request().url().startsWith(`${base}/`) ? r.continue() : r.abort(),
    );
    await context.routeWebSocket('**/*', (socket) => socket.close());
    // Fresh profile: only the mock engine is chosen; no setting of ours is stored.
    await context.addInitScript(() => {
      if (!sessionStorage.getItem('seen'))
        localStorage.setItem('lkjstr:mock', JSON.stringify({ live: false, threads: true }));
      sessionStorage.setItem('seen', '1');
    });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { bottom: INSET } });
    const tap = (sel) => page.locator(sel).first().tap();
    const shot = async (name) =>
      shots && (await page.screenshot({ path: `${shots}/${size}-${name}.png` }));
    await page.goto(base);
    await page.locator('.view[data-kind="home"] .note').first().waitFor();
    assert.equal(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), true);

    // 1. A fresh profile puts the bar at the bottom edge, above the inset and the collapsed Post bar above it.
    let at = await barAt(page);
    assert.equal(at.bottom, true, `${size}: default is bottom`);
    assert.equal(at.tabs, true, `${size}: tile tabs follow the bar to the bottom`);
    const open = await rect(page, '.pane:not(.min) > .body');
    const tabs = await rect(page, '.pane:not(.min) > .strip');
    assert.ok(tabs.y >= open.b - 0.5, `${size}: the tile's tabs sit under its content`);
    assert.equal(
      await page.locator('.pane:not(.min).marks').count(),
      1,
      `${size}: cramped tabs show marks`,
    );
    assert.equal(await stored(page), null, `${size}: nothing stored for a default`);
    const bar = await rect(page, '.bar');
    assert.ok(
      Math.abs(bar.b - (at.inner - INSET)) <= 1,
      `${size}: bar ends at ${bar.b}, inset starts ${at.inner - INSET}`,
    );
    const stage = await rect(page, '.stage');
    assert.ok(stage.b <= bar.y + 0.5, `${size}: tiles end above the bar`);
    const post = await rect(page, '.pane.min');
    assert.ok(post.b <= bar.y + 0.5, `${size}: the collapsed Post bar sits above the bar`);
    await controls(page, size);
    await shot('default-bottom');

    // A tab has no × of its own here: one button at the screen's edge closes the tab in front (owner Post 418133).
    const reading = '.pane:not(.min)';
    const names = () =>
      page.locator(`${reading} .tab`).evaluateAll((all) => all.map((tab) => tab.dataset.view));
    assert.equal(await page.locator('.tab > .x:visible').count(), 0, `${size}: no × on a tab`);
    assert.equal(await page.locator('.edge-x:visible').count(), 1, `${size}: one close button`);
    const edge = await rect(page, `${reading} > .strip > .edge-x`);
    assert.ok(
      edge.w >= 47.5 && edge.h >= 36 && Math.abs(edge.r - width) <= 0.5,
      `${size}: the close button is 48px at the screen's edge (${JSON.stringify(edge)})`,
    );
    const all = await names();
    const first = await page.locator(`${reading} .tab.active`).getAttribute('data-view');
    await tap(`${reading} .tab:not(.active) .tab-pick`);
    const front = await page.locator(`${reading} .tab.active`).getAttribute('data-view');
    assert.notEqual(front, first, `${size}: a tap picks a tab`);
    await tap(`${reading} > .strip > .edge-x`);
    assert.deepEqual(
      await names(),
      all.filter((view) => view !== front),
      `${size}: it closes the tab in front alone`,
    );
    assert.deepEqual(
      await rect(page, `${reading} > .strip > .edge-x`),
      edge,
      `${size}: and stays where it was`,
    );
    await tap(`${reading} > .strip > .icon`);
    await page.locator('.menu button', { hasText: 'Reopen' }).tap();
    const kinds = (list) => list.map((view) => view.split('~')[0]); // a reopened tab has an id of its own
    assert.deepEqual(kinds(await names()), kinds(all), `${size}: Reopen puts it back in its place`);
    await tap(`${reading} .tab[data-view="${first}"] .tab-pick`);
    await page.locator('.view[data-kind="home"] .note').first().waitFor();

    // 2. Every bar control works, and menus rise from the bar.
    await tap('.brand');
    const menu = await rect(page, '.menu');
    assert.ok(menu.b <= bar.y + 0.5 && menu.y >= 0, `${size}: the name menu rises above the bar`);
    await shot('bar-menu');
    await page.keyboard.press('Escape');
    await tap('.bar [data-tab-search]');
    const search = await rect(page, '.tsearch');
    assert.ok(search.b <= bar.y + 0.5 && search.y >= 0, `${size}: tab search rises above the bar`);
    await page.keyboard.press('Escape');
    await tap('.bar .icon:has(.i-pen)');
    await page.locator('.post-layer .view[data-kind="compose"]').waitFor(); // a phone's Post is a full-screen layer
    await tap('.post-head button');
    await tap('.acct');
    await page
      .locator('.view[data-kind="login"], .view[data-kind="account"], .menu')
      .first()
      .waitFor();
    await page.keyboard.press('Escape');
    await tap('lava89-spaces button:nth-child(2)');
    await page.locator('lava89-spaces button.on', { hasText: '2' }).waitFor();
    await tap('lava89-spaces button:nth-child(1)');
    await page.locator('lava89-spaces button.on', { hasText: '1' }).waitFor();
    await page.locator('.view[data-kind="home"] .note').first().waitFor();

    // 3. Settings changes it at once, both ways, without a reload; the choice survives one.
    await tap('.brand');
    await page.locator('.menu button', { hasText: 'Settings' }).first().tap();
    const row = page.locator('[data-entry="barAt"]');
    await row.scrollIntoViewIfNeeded();
    assert.equal(await row.locator('select').inputValue(), 'device');
    await shot('settings-row');
    await page.evaluate(() => (window.__same = 1));
    await row.locator('select').selectOption('top');
    at = await barAt(page);
    assert.deepEqual([at.bottom, Math.round(at.top)], [false, 0], `${size}: top applied at once`);
    assert.equal(at.tabs, false, `${size}: tile tabs follow the bar to the top`);
    assert.equal(await page.evaluate(() => window.__same), 1, `${size}: no reload`);
    await controls(page, size).catch(() => undefined); // the inset check is for the bottom bar
    await shot('phone-top');
    await tap('.brand');
    const hung = await rect(page, '.menu');
    assert.ok(
      hung.y >= (await rect(page, '.brand')).b,
      `${size}: the top bar's menu hangs below it (${JSON.stringify(hung)})`,
    );
    await page.keyboard.press('Escape');
    await page.reload();
    await page.locator('.view[data-kind="settings"], .view[data-kind="home"]').first().waitFor();
    at = await barAt(page);
    assert.deepEqual([at.bottom, Math.round(at.top)], [false, 0], `${size}: top survives a reload`);
    assert.match(await stored(page), /"barAt":"top"/);
    await tap('.brand');
    await page.locator('.menu button', { hasText: 'Settings' }).first().tap();
    await page.locator('[data-entry="barAt"] select').selectOption('device');
    at = await barAt(page);
    assert.equal(at.bottom, true, `${size}: bottom applied at once`);
    assert.ok(Math.abs(at.top - (await rect(page, '.bar')).y) < 1 && at.top > height / 2);
    await page.reload();
    await page
      .locator('.view[data-kind="home"] .note, .view[data-kind="settings"]')
      .first()
      .waitFor();
    assert.equal((await barAt(page)).bottom, true, `${size}: bottom survives a reload`);
    assert.doesNotMatch((await stored(page)) ?? '', /barAt/, `${size}: the default is not stored`);
    await controls(page, size);

    // 4. Tile tabs set apart from the bar: at the top under a bottom bar, kept through a reload, then following again.
    await tap('.brand');
    await page.locator('.menu button', { hasText: 'Settings' }).first().tap();
    await page.locator('[data-entry="tabsAt"] select').selectOption('top');
    assert.deepEqual(
      Object.values(await barAt(page)).slice(0, 2),
      [true, false],
      `${size}: tabs top`,
    );
    await page.reload();
    await page.locator('.view[data-kind="settings"], .view[data-kind="home"]').first().waitFor();
    assert.deepEqual(Object.values(await barAt(page)).slice(0, 2), [true, false], `${size}: kept`);
    assert.match(await stored(page), /"tabsAt":"top"/);
    await page.locator('[data-entry="tabsAt"] select').selectOption('bar');
    assert.equal((await barAt(page)).tabs, true, `${size}: tabs follow the bar again`);
    assert.doesNotMatch((await stored(page)) ?? '', /tabsAt/, `${size}: following is not stored`);

    // 5. Post open with a keyboard's worth less height (as Android resizes): the bar stays one row under the tiles.
    await tap('.bar .icon:has(.i-pen)');
    await page.locator('.post-layer textarea').first().tap();
    await page.setViewportSize({ width, height: Math.round(height * 0.6) });
    await shot('compose-keyboard');
    const kb = await rect(page, '.bar');
    assert.ok(
      kb.h >= 44 && kb.b <= height * 0.6 - INSET + 1,
      `${size}: bar fits above a shrunk viewport`,
    );
    await page.setViewportSize({ width, height });
    await tap('.post-head button');
  } finally {
    await context.close();
  }
}

// Wider than a phone the bar stays on top, with the default setting.
async function wide(browser, base, width, settings) {
  const context = await browser.newContext({ viewport: { width, height: 844 }, locale: 'en-US' });
  try {
    await context.route('**/*', (r) =>
      r.request().url().startsWith(`${base}/`) ? r.continue() : r.abort(),
    );
    await context.routeWebSocket('**/*', (socket) => socket.close());
    await context.addInitScript((settings) => {
      localStorage.setItem('lkjstr:mock', JSON.stringify({ live: false, threads: true }));
      if (settings) localStorage.setItem('lkjstr:settings', JSON.stringify(settings));
    }, settings);
    const page = await context.newPage();
    await page.goto(base);
    await page.locator('.view[data-kind="home"] .note').first().waitFor();
    const at = await barAt(page);
    const bottom = settings?.barAt === 'bottom';
    const tabs = settings?.tabsAt ? settings.tabsAt === 'bottom' : bottom;
    assert.deepEqual(
      [at.bottom, at.tabs],
      [bottom, tabs],
      `${width}px ${JSON.stringify(settings)}`,
    );
    if (!bottom) assert.equal(Math.round(at.top), 0, `${width}px keeps the bar on top`);
    if (tabs) {
      // Every row of tabs sits under its tile's content; menus from it rise.
      const below = await page.evaluate(() =>
        [...document.querySelectorAll('.pane:not(.min, .vtabs) > .strip')].every(
          (s) =>
            s.getBoundingClientRect().top >=
            s.parentElement.querySelector('.body').getBoundingClientRect().bottom - 0.5,
        ),
      );
      assert.ok(below, `${width}px: tabs under their content`);
      const menu = page.locator('.pane:not(.min) > .strip > .icon').first();
      await menu.click();
      const m = await rect(page, '.menu');
      assert.ok(
        m.b <= (await menu.boundingBox()).y + 0.5,
        `${width}px: the tile menu rises from its tabs`,
      );
      await page.keyboard.press('Escape');
    }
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
  const browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] });
  try {
    for (const width of [481, 768, 1280]) await wide(browser, base, width);
    await wide(browser, base, 1280, { barAt: 'bottom' });
    await wide(browser, base, 1280, { tabsAt: 'bottom' });
    await wide(browser, base, 1280, { barAt: 'bottom', tabsAt: 'top' });
    for (const size of [
      [390, 844],
      [360, 780],
    ])
      await run(browser, base, size);
    console.log(
      'ok smoke bar bottom (390x844, 360x780, touch, 34px inset; tile tabs follow; wide overrides)',
    );
  } finally {
    await browser.close();
  }
} finally {
  if (server.exitCode === null) {
    server.kill();
    await once(server, 'exit');
  }
}
