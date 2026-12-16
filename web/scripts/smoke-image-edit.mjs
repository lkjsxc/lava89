// The picture editor before an upload (docs/design.md#writing-and-acting), in the mock build with a real browser.
// A photo with EXIF Orientation 6 and a GPS block uploads at once and says "No location"; Edit opens the editor
// over it. At 1440 by mouse: a left turn undoes the camera's turn, Done uploads a 1200 x 800 copy laid out as drawn;
// reopened, a Square crop dragged by its corner gives a square copy that keeps the turn. At 390 by finger: the
// editor fills the screen, a dragged corner and Flip give a smaller mirrored copy; Cancel keeps the picture.
// Set LAVA89_IMGEDIT_SHOTS=dir for captures.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { join, segment, text, tiff } from '../tests/image-fixtures.ts';

const shots = process.env.LAVA89_IMGEDIT_SHOTS;
const chrome =
  process.env.LAVA89_CHROME ??
  `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`;
const server = spawn(process.execPath, [
  fileURLToPath(new URL('./serve.ts', import.meta.url)),
  '--port=0',
  '--test-relay=ws://127.0.0.1:1',
]);
const shoot = async (page, name) =>
  shots && (await page.screenshot({ path: `${shots}/${name}.png` }));

async function open(browser, base, lang, viewport, phone) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 2,
    isMobile: phone,
    hasTouch: phone,
    locale: lang === 'ja' ? 'ja-JP' : 'en-US',
  });
  await context.route('**/*', (r) =>
    r.request().url().startsWith(`${base}/`) ? r.continue() : r.abort(),
  );
  await context.routeWebSocket('**/*', (socket) => socket.close());
  await context.addInitScript((l) => {
    localStorage.setItem('lkjstr:mock', JSON.stringify({ live: false }));
    localStorage.setItem('lkjstr:settings', JSON.stringify({ language: l }));
  }, lang);
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', (e) => assert.fail(`page error: ${e.message}`));
  await page.goto(base);
  await page.locator('.view[data-kind="home"] .note').first().waitFor();
  return { context, page };
}

/** A 1200 x 800 JPEG in four colours (red, green / blue, yellow), stored turned: EXIF Orientation 6, and a place. */
async function photo(page) {
  const drawn = await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 1200;
    c.height = 800;
    const g = c.getContext('2d');
    for (const [x, y, colour] of [
      [0, 0, '#f00'],
      [600, 0, '#0f0'],
      [0, 400, '#00f'],
      [600, 400, '#ff0'],
    ]) {
      g.fillStyle = colour;
      g.fillRect(x, y, 600, 400);
    }
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.95));
    return [...new Uint8Array(await blob.arrayBuffer())];
  });
  const jpeg = new Uint8Array(drawn);
  const exif = segment(0xe1, join(text('Exif\0\0'), tiff(true)));
  const buffer = Buffer.from(join(jpeg.subarray(0, 2), exif, jpeg.subarray(2)));
  return { name: 'IMG_0412.jpg', mimeType: 'image/jpeg', buffer };
}

/** The picture in the draft's thumb: its size and the colour near each corner. */
const thumb = (page) =>
  page.locator('.thumb.done img').evaluate(async (img) => {
    const pic = new Image();
    pic.src = img.src;
    await pic.decode();
    const c = document.createElement('canvas');
    c.width = pic.naturalWidth;
    c.height = pic.naturalHeight;
    const g = c.getContext('2d');
    g.drawImage(pic, 0, 0);
    const at = (fx, fy) => {
      const [r, gr, b] = g.getImageData(
        Math.floor(fx * c.width),
        Math.floor(fy * c.height),
        1,
        1,
      ).data;
      const on = (v) => (v > 160 ? 1 : v < 90 ? 0 : '?');
      return (
        { 100: 'red', '010': 'green', '001': 'blue', 110: 'yellow' }[`${on(r)}${on(gr)}${on(b)}`] ??
        `${r},${gr},${b}`
      );
    };
    return {
      w: c.width,
      h: c.height,
      tl: at(0.1, 0.1),
      tr: at(0.9, 0.1),
      bl: at(0.1, 0.9),
      br: at(0.9, 0.9),
    };
  });
const editor = (page) => page.locator('dialog.imged.ready');
const size = async (page) => (await editor(page).locator('.imged-size').innerText()).trim();
const center = async (loc) => {
  const r = await loc.boundingBox();
  return [r.x + r.width / 2, r.y + r.height / 2];
};

async function desktop(browser, base) {
  const { context, page } = await open(browser, base, 'en', { width: 1440, height: 900 }, false);
  try {
    const compose = page.locator('.view[data-kind="compose"]');
    await compose.locator('input[type="file"]').setInputFiles(await photo(page));
    await compose.locator('.thumb.done').waitFor();
    assert.equal(await compose.locator('.thumb .place').innerText(), 'No location');
    const before = await thumb(page);
    // The browser shows the photo upright: the camera stored it turned, and Orientation says so.
    assert.deepEqual(before, { w: 800, h: 1200, tl: 'blue', tr: 'red', bl: 'yellow', br: 'green' });
    await compose.locator('.thumb .ed').click();
    await editor(page).waitFor();
    assert.equal(await size(page), '800 × 1200');
    await shoot(page, '1440x900-en-editor');
    await editor(page).locator('[data-t="turn"]').click();
    assert.equal(await size(page), '1200 × 800');
    await editor(page).getByRole('button', { name: 'Done' }).click();
    await editor(page).waitFor({ state: 'detached' });
    await compose.locator('.thumb.done').waitFor();
    assert.deepEqual(await thumb(page), {
      w: 1200,
      h: 800,
      tl: 'red',
      tr: 'green',
      bl: 'blue',
      br: 'yellow',
    });
    // Reopened on the chosen photo with that turn: a square, its corner dragged in by mouse.
    await compose.locator('.thumb .ed').click();
    await editor(page).waitFor();
    assert.equal(await size(page), '1200 × 800');
    await editor(page).getByRole('radio', { name: 'Square' }).click();
    assert.equal(await size(page), '800 × 800');
    const [x, y] = await center(editor(page).locator('.imged-se'));
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 60, y - 90, { steps: 6 });
    await shoot(page, '1440x900-en-editor-square');
    await page.mouse.up();
    const [cx, cy] = await center(editor(page).locator('.imged-crop'));
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 400, cy, { steps: 6 });
    await page.mouse.up();
    const [w, h] = (await size(page)).split(' × ').map(Number);
    assert.ok(w === h && w < 800 && w > 300, `a smaller square (${w} × ${h})`);
    await page.keyboard.press('Enter');
    await editor(page).waitFor({ state: 'detached' });
    await compose.locator('.thumb.done').waitFor();
    const square = await thumb(page);
    assert.ok(
      square.w === w && square.h === h,
      `the copy is the square (${square.w} × ${square.h})`,
    );
    assert.equal(square.tr, 'green', 'moved right, the square ends in the green corner');
    assert.equal(await compose.locator('.thumb').count(), 1, 'one picture in the draft');
    await shoot(page, '1440x900-en-draft');
  } finally {
    await context.close();
  }
}

async function phone(browser, base) {
  const { context, page } = await open(browser, base, 'ja', { width: 390, height: 844 }, true);
  try {
    await page.locator('.pane.min .tab').tap();
    const layer = page.locator('.post-layer');
    await layer.waitFor();
    await layer.locator('input[type="file"]').setInputFiles(await photo(page));
    await layer.locator('.thumb.done').waitFor();
    assert.equal(await layer.locator('.thumb .place').innerText(), '位置情報なし');
    await layer.locator('.thumb .ed').tap();
    await editor(page).waitFor();
    const full = await editor(page).boundingBox();
    assert.deepEqual(
      [full.x, full.y, full.width, full.height],
      [0, 0, 390, 844],
      'the editor is the screen',
    );
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= 390),
      'nothing runs off the side',
    );
    await shoot(page, '390x844-ja-editor');
    // A finger drags the lower right corner up and in.
    const cdp = await context.newCDPSession(page);
    const touch = (type, x, y) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
      });
    const [x, y] = await center(editor(page).locator('.imged-se'));
    await touch('touchStart', x, y);
    // At a finger's pace, coming to rest before it lifts: an instant drag reads as a fling, and Chrome then spends
    // the next tap on stopping that fling.
    for (let i = 1; i <= 8; i++) {
      await touch('touchMove', x - i * 12, y - i * 20);
      await page.waitForTimeout(16);
    }
    await page.waitForTimeout(120);
    await shoot(page, '390x844-ja-editor-held');
    await touch('touchEnd');
    const [w, h] = (await size(page)).split(' × ').map(Number);
    assert.ok(w < 800 && h < 1200 && w > 200, `a smaller crop (${w} × ${h})`);
    await editor(page).locator('[data-t="flip"]').tap();
    await shoot(page, '390x844-ja-editor-flipped');
    await editor(page).getByRole('button', { name: '完了' }).tap();
    await editor(page).waitFor({ state: 'detached' });
    await layer.locator('.thumb.done').waitFor();
    const flipped = await thumb(page);
    assert.ok(Math.abs(flipped.w - w) <= 1 && Math.abs(flipped.h - h) <= 1, 'the copy is the crop');
    assert.equal(flipped.tr, 'blue', 'mirrored: the upper left of the crop is now on the right');
    // Cancel keeps the picture as it is.
    await layer.locator('.thumb .ed').tap();
    await editor(page).waitFor();
    await editor(page).locator('[data-t="turn"]').tap();
    await editor(page).getByRole('button', { name: 'キャンセル' }).tap();
    await editor(page).waitFor({ state: 'detached' });
    assert.deepEqual(await thumb(page), flipped);
    await shoot(page, '390x844-ja-draft');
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
    await desktop(browser, base);
    await phone(browser, base);
    console.log(
      'ok smoke image edit (1440 mouse en, 390 touch ja; turn, square, flip, cancel, no location)',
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
