import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const dimensions = [
  ['clock', 390],
  ['clock', 900],
  ['clock', 1440],
  ['daily-note', 390],
  ['daily-note', 1440],
  ['tag-board', 390],
  ['tag-board', 1440],
  ['lava-lamp', 390],
  ['lava-lamp', 1440],
];

async function clockFits(child) {
  const time = child.locator('#time').filter({ hasText: /^\d\d:\d\d$/ });
  await time.waitFor();
  const fits = await time.evaluate((node) => {
    const { left, right, top, bottom } = node.getBoundingClientRect();
    return left > 8 && right < innerWidth - 8 && top > 8 && bottom < innerHeight - 8;
  });
  assert.ok(fits);
}

async function lampPainted(child) {
  await child.locator('canvas').evaluate(async (canvas) => {
    const gl = canvas.getContext('webgl2');
    const context = gl ? undefined : canvas.getContext('2d');
    const pixel = new Uint8Array(4);
    for (let tick = 0; tick < 120; tick++) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const colors = new Set();
      for (const row of [0.2, 0.5, 0.8]) {
        for (const column of [0.1, 0.3, 0.5, 0.7, 0.9]) {
          const x = Math.floor(column * canvas.width);
          const y = Math.floor(row * canvas.height);
          if (gl) gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
          else pixel.set(context.getImageData(x, y, 1, 1).data);
          colors.add(pixel.join(','));
        }
      }
      if (colors.size > 1) return;
    }
    throw new Error('Lava lamp has not painted its field');
  });
}

async function captureLauncher({ base, context, child, capture }) {
  for (const width of [390, 1440]) {
    for (const theme of ['light', 'dark']) {
      const ctx = await context(width, theme);
      try {
        const page = await ctx.newPage();
        await page.goto(base);
        await page.locator('.pane.cur .strip').getByTitle('New tab', { exact: true }).click();
        const launcher = page.locator('.launcher:visible');
        const section = launcher.getByRole('heading', { name: 'Napplets' });
        await section.waitFor();
        await launcher.getByRole('button', { name: /^Lava lamp/ }).waitFor();
        await section.evaluate((node) => node.scrollIntoView({ block: 'start' }));
        await page.screenshot({ path: join(capture, `new-tab-${width}-${theme}.png`) });
        if (width === 1440 && theme === 'dark') {
          await launcher.getByRole('button', { name: /^Clock/ }).click();
          await clockFits(child(page));
          await page.locator('.pane.cur .strip').getByTitle('Tile menu', { exact: true }).click();
          await page.getByText('About', { exact: true }).click();
          const dialog = page.getByRole('dialog', { name: 'About' });
          await dialog.getByRole('heading', { name: 'Clock' }).waitFor();
          await dialog
            .locator('code')
            .filter({ hasText: /^[a-f0-9]{64}$/ })
            .waitFor();
          await page.screenshot({ path: join(capture, 'about-clock-1440-dark.png') });
        }
      } finally {
        await ctx.close();
      }
    }
  }
}

export async function checkNappletSamples(options) {
  const { context, base, samples, child, signIn, capture, actor } = options;
  if (capture) mkdirSync(capture, { recursive: true });
  for (const [id, width] of dimensions) {
    for (const theme of capture ? ['light', 'dark'] : ['light']) {
      const ctx = await context(width, theme);
      try {
        const page = await ctx.newPage();
        if (id === 'daily-note') await signIn(page);
        await page.goto(`${base}/open/${samples[id].reference}`);
        const frame = child(page);
        if (id === 'clock') await clockFits(frame);
        else if (id === 'daily-note') {
          await frame.getByText('Your notes today: 2', { exact: true }).waitFor();
        } else if (id === 'tag-board') {
          await frame.getByText(actor.content).first().waitFor();
          await frame.getByRole('button', { name: 'Fixture author' }).first().waitFor();
        } else await lampPainted(frame);
        if (capture) await page.screenshot({ path: join(capture, `${id}-${width}-${theme}.png`) });
        if (id === 'tag-board' && width === 1440 && theme === 'light') {
          await frame.getByRole('button', { name: actor.content }).first().click();
          await page
            .locator('.view[data-kind="thread"]:visible')
            .getByText(actor.content)
            .waitFor();
        }
      } finally {
        await ctx.close();
      }
    }
  }
  if (capture) await captureLauncher(options);
}
