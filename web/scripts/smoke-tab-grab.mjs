// The tab grab in real Chromium, including native capture and simultaneous touch contacts.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const shots = process.env.LAVA89_TAB_GRAB_SHOTS;
const theme = process.env.LAVA89_TAB_GRAB_THEME ?? 'light';
const chrome =
  process.env.LAVA89_CHROME ??
  `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`;
const stored = 'lkjstr:layout:guest';
const tile = (id, tabs, vtabs) => ({ type: 'pane', id, tabs, active: tabs[0], vtabs });
const a = tile('a', ['docs', 'settings']);
const b = tile('b', ['account', 'stats']);
const before = [a, b].map(({ id, tabs, active }) => ({ id, tabs, active }));
const layout = (width, vertical) => ({
  type: 'split',
  id: 'work',
  dir: width < 760 ? 'col' : 'row',
  sizes: [0.5, 0.5],
  children: [a, { ...b, vtabs: vertical }],
});

const at = (page, id) => page.locator(`.pane[data-pane="${id}"]`);
const globalNew = (page) => page.locator('.bar').getByRole('button', { name: 'Commands' });
async function tileNew(page, id = 'a') {
  await at(page, id).getByTitle('Tile menu', { exact: true }).click();
  return page.getByRole('menuitem', { name: /^New tab/ });
}
async function point(locator, fx = 0.5, fy = 0.5) {
  const box = await locator.boundingBox();
  assert.ok(box, `missing grab point for ${locator}`);
  return { x: Math.round(box.x + box.width * fx), y: Math.round(box.y + box.height * fy) };
}
const account = (page) => at(page, 'b').locator('.tab[data-view="account"]');
const mouse = (cdp, type, p, pressed = type !== 'mouseReleased') =>
  cdp.send('Input.dispatchMouseEvent', {
    type,
    ...p,
    buttons: pressed ? 1 : 0,
    button: pressed || type === 'mouseReleased' ? 'left' : 'none',
    clickCount: type === 'mouseMoved' ? 0 : 1,
    force: pressed ? 0.5 : 0,
  });
const touch = (cdp, type, touchPoints = []) =>
  cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
const state = (page) =>
  page.locator('.wm .pane').evaluateAll((panes) =>
    panes.map((p) => ({
      id: p.dataset.pane,
      tabs: [...p.querySelectorAll('.tab')].map((t) => t.dataset.view),
      active: p.querySelector('.tab.active')?.dataset.view,
    })),
  );
const clean = async (page) => {
  assert.equal(await page.locator('.layer :is(.ghost, .drop)').count(), 0);
};
const held = async (page, caret) => {
  await page.locator('.layer .ghost').first().waitFor();
  assert.equal(await page.locator('.layer .ghost').count(), 1);
  assert.equal(await page.locator('.layer .drop:visible').count(), 1);
  assert.equal(await page.locator('.layer .drop.caret').count(), Number(caret));
};
const capture = (page, width, frame) =>
  shots && page.screenshot({ path: join(shots, `${theme}-${width}-${frame}.png`) });

async function dropNew(page, cdp, width, source, target) {
  const from = await point(source === 'bar' ? globalNew(page) : await tileNew(page));
  const to =
    target === 'strip' || target === 'column'
      ? await point(account(page), 0.25, 0.25)
      : await point(at(page, 'b').locator('.body'), 0.5, target === 'split' ? 0.9 : 0.5); // tabs can be below
  if (source === 'bar') {
    await mouse(cdp, 'mousePressed', from);
    await mouse(cdp, 'mouseMoved', to);
  } else {
    await touch(cdp, 'touchStart', [{ ...from, id: 1 }]);
    await touch(cdp, 'touchMove', [{ ...to, id: 1 }]);
  }
  const insert = target === 'strip' || target === 'column';
  await held(page, insert);
  assert.equal(await page.locator('.ghost').textContent(), 'New tab');
  assert.deepEqual(await state(page), before, 'preview changed the layout');
  assert.equal(await page.locator('.layer .menu').count(), 0);
  await capture(page, width, `${source}-${target}-held`);
  if (source === 'bar') await mouse(cdp, 'mouseReleased', to);
  else await touch(cdp, 'touchEnd');
  const after = await state(page);
  assert.deepEqual(after[0], before[0]);
  if (target === 'split') {
    assert.equal(after.length, 3);
    assert.deepEqual(after[1], before[1]);
    assert.deepEqual(after[2]?.tabs, ['new']);
    assert.equal(after[2]?.active, 'new');
  } else {
    assert.deepEqual(after, [
      before[0],
      { id: 'b', tabs: insert ? ['new', ...b.tabs] : [...b.tabs, 'new'], active: 'new' },
    ]);
  }
  await clean(page);
  await capture(page, width, `${source}-${target}-dropped`);
  if (target === 'strip') {
    await page.waitForFunction(
      (key) => JSON.parse(localStorage.getItem(key))?.children[1]?.tabs[0] === 'new',
      stored,
    );
    await page.reload();
    await account(page).waitFor();
    assert.deepEqual(await state(page), after);
  }
}

async function clicks(page, cdp) {
  // A press opens the command field and changes no tab; its last row opens New tab.
  const from = await point(globalNew(page));
  const field = page.locator('.tsearch input');
  await mouse(cdp, 'mousePressed', from);
  await mouse(cdp, 'mouseReleased', from);
  await field.waitFor();
  assert.deepEqual(await state(page), before);
  await mouse(cdp, 'mousePressed', from);
  await mouse(cdp, 'mouseReleased', from);
  await field.waitFor({ state: 'detached' });
  await globalNew(page).press('Enter');
  await field.waitFor();
  const lastRow = page.getByRole('option', { name: /^See everything/ });
  await lastRow.click();
  const inA = { id: 'a', tabs: [...a.tabs, 'new'], active: 'new' };
  assert.deepEqual(await state(page), [inA, before[1]]);
  await globalNew(page).press('Enter');
  await lastRow.click();
  assert.deepEqual(await state(page), [inA, before[1]]);
  const item = await tileNew(page, 'b');
  await item.tap();
  assert.equal(await item.count(), 0);
  assert.deepEqual(await state(page), [
    inA,
    { id: 'b', tabs: [...b.tabs, 'new~2'], active: 'new~2' },
  ]);
  await clean(page);
}

// A person's tab shows their face in a narrow rail. A missing draggable="false" leaves that picture natively
// draggable: a long press on it lifts the image (iOS, Android), whose drag cancels the grab. CDP touch cannot start
// that native drag, so the picture's own attribute is the check, and the hold on it must still move the tab.
const faces = { type: 'pane', id: 'f', tabs: ['global', 'docs'], active: 'global', vtabs: true };
const facesReady = (page) => at(page, 'f').locator('.body .av').first();
async function faceGrab(page, cdp) {
  await facesReady(page).click();
  const face = at(page, 'f').locator('.tab[data-view="profile"] .tmark img');
  await face.waitFor();
  const drags = await page.locator('.strip img').evaluateAll((all) => all.map((i) => i.draggable));
  assert.ok(
    drags.length > 0 && drags.every((d) => d === false),
    `strip pictures draggable: ${drags}`,
  );
  const from = await point(face);
  const to = await point(at(page, 'f').locator('.tab[data-view="global"]'), 0.5, 0.25);
  await touch(cdp, 'touchStart', [{ ...from, id: 1 }]);
  await page.locator('.layer .ghost').waitFor();
  await touch(cdp, 'touchMove', [{ ...to, id: 1 }]);
  await page.locator('.layer .drop.caret:visible').waitFor();
  await touch(cdp, 'touchEnd');
  assert.deepEqual((await state(page))[0]?.tabs, ['profile', 'global', 'docs']);
  await clean(page);
}

async function cancelNew(page, cdp, reason) {
  const from = await point(globalNew(page));
  const to = await point(at(page, 'b'));
  if (reason === 'touchCancel') {
    await touch(cdp, 'touchStart', [{ ...from, id: 1 }]);
    await touch(cdp, 'touchMove', [{ ...to, id: 1 }]);
    await held(page, false);
    await touch(cdp, 'touchCancel');
  } else {
    await mouse(cdp, 'mousePressed', from);
    await mouse(cdp, 'mouseMoved', to);
    await held(page, false);
    if (reason === 'escape') await page.keyboard.press('Escape');
    else {
      await mouse(cdp, 'mouseMoved', from);
      // Its preview goes before the release; until then the shown drop would land.
      await page.evaluate(
        () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
      );
    }
    await mouse(cdp, 'mouseReleased', reason === 'escape' ? to : from);
  }
  await clean(page);
  assert.deepEqual(await state(page), before, reason);
  assert.deepEqual(
    await page.evaluate(
      (key) =>
        JSON.parse(localStorage.getItem(key)).children.map(({ id, tabs, active }) => ({
          id,
          tabs,
          active,
        })),
      stored,
    ),
    before,
    reason,
  );
}

async function twoGrabs(page, cdp, width, mixed) {
  const first = {
    ...(await point(at(page, 'a').locator('.tab[data-view="settings"]'), 0.25)),
    id: 1,
  };
  const second = { ...(await point(account(page), 0.25)), id: 2 };
  const firstDrop = { ...(await point(at(page, 'b'))), id: 1 };
  const secondDrop = { ...(await point(at(page, 'a'))), id: 2 };
  await page.evaluate(({ x, y }) => {
    window.addEventListener(
      'pointermove',
      (e) => {
        if (e.pointerType === 'touch' && e.clientX === x && e.clientY === y)
          window.secondGrabMoved = true;
      },
      true,
    );
  }, secondDrop);
  if (mixed) {
    const { x, y } = first;
    await mouse(cdp, 'mousePressed', { x, y });
    await touch(cdp, 'touchStart', [second]);
    await touch(cdp, 'touchMove', [secondDrop]);
    await page.waitForFunction(() => window.secondGrabMoved);
    await touch(cdp, 'touchEnd');
    await clean(page);
    assert.deepEqual(await state(page), before);
    assert.equal(await page.locator('.pane.cur').getAttribute('data-pane'), 'a');
    await mouse(cdp, 'mouseMoved', { x: firstDrop.x, y: firstDrop.y });
  } else {
    await touch(cdp, 'touchStart', [first]);
    await page.locator('.layer .ghost').waitFor();
    await touch(cdp, 'touchMove', [firstDrop]);
    await held(page, false);
    await touch(cdp, 'touchStart', [firstDrop, second]);
    const transform = await page.locator('.ghost').evaluate((ghost) => ghost.style.transform);
    await touch(cdp, 'touchMove', [firstDrop, secondDrop]);
    await page.waitForFunction(() => window.secondGrabMoved);
    assert.equal(
      await page.locator('.ghost').evaluate((ghost) => ghost.style.transform),
      transform,
    );
    await capture(page, width, 'two-touch-held');
  }
  await held(page, false);
  assert.equal(await page.locator('.ghost').textContent(), 'Settings');
  assert.deepEqual(await state(page), before);
  if (mixed) await mouse(cdp, 'mouseReleased', { x: firstDrop.x, y: firstDrop.y });
  else await touch(cdp, 'touchEnd');
  const after = [
    { id: 'a', tabs: ['docs'], active: 'docs' },
    { id: 'b', tabs: [...b.tabs, 'settings'], active: 'settings' },
  ];
  assert.deepEqual(await state(page), after);
  await clean(page);
  if (!mixed) await capture(page, width, 'two-touch-dropped');
}

const args = [
  fileURLToPath(new URL('./serve.ts', import.meta.url)),
  '--port=0',
  '--test-relay=ws://127.0.0.1:1',
];
const server = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'inherit'] });
const exited = once(server, 'exit');
try {
  const base = await Promise.race([
    once(server.stdout, 'data').then(([chunk]) => String(chunk).trim()),
    exited.then(([code]) => {
      throw new Error(`tab grab server exited ${code}`);
    }),
  ]);
  assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
  if (shots) await mkdir(shots, { recursive: true });
  const browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] });
  try {
    for (const width of [390, 1440]) {
      async function run(
        check,
        vertical = false,
        initial = layout(width, vertical),
        ready = account,
      ) {
        const context = await browser.newContext({
          viewport: { width, height: width === 390 ? 844 : 900 },
          isMobile: width === 390,
          hasTouch: true,
          locale: 'en-US',
          serviceWorkers: 'block',
        });
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', (error) => errors.push(error.message));
        page.setDefaultTimeout(7000);
        try {
          await context.route('**/*', (route) =>
            route.request().url().startsWith(`${base}/`) ? route.continue() : route.abort(),
          );
          await context.routeWebSocket('**/*', (socket) => socket.close());
          await context.addInitScript(
            ({ key, initial, theme }) => {
              if (localStorage.getItem(key) === null)
                localStorage.setItem(key, JSON.stringify(initial));
              localStorage.setItem(
                'lkjstr:mock',
                JSON.stringify({ live: false, accounts: 'none' }),
              );
              localStorage.setItem('lkjstr:settings', JSON.stringify({ language: 'en', theme }));
            },
            { key: stored, initial, theme },
          );
          await page.goto(base);
          await ready(page).waitFor();
          const cdp = await context.newCDPSession(page);
          await check(page, cdp);
          assert.deepEqual(errors, []);
        } finally {
          await context.close();
        }
      }
      for (const source of ['bar', 'tile'])
        for (const target of ['strip', 'tile', 'split', 'column'])
          await run((page, cdp) => dropNew(page, cdp, width, source, target), target === 'column');
      await run(clicks);
      if (width === 390) await run(faceGrab, true, faces, facesReady);
      for (const reason of ['escape', 'touchCancel', 'outside'])
        await run((page, cdp) => cancelNew(page, cdp, reason));
      for (const mixed of [false, true])
        await run((page, cdp) => twoGrabs(page, cdp, width, mixed));
    }
  } finally {
    await browser.close();
  }
  console.log('ok tab grab at 390 and 1440: placement, cancellation, pointer ownership and faces');
} finally {
  server.kill();
  await exited;
}
