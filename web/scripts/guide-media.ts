// The pictures of the guide (owner, 2026-12-12 Post 231358: images or a video that explain splitting a tile). They are
// made from the real interface, never drawn by hand: the mock build (synthetic notes and people only) in Chromium,
// driven through the real drag: a tab is carried to the right edge of its tile, the shaded half shows, the tile
// splits. Every frame is a screenshot; ImageMagick (`convert`, with WebP) joins them into a looping WebP, and the
// moment before release is kept as a still for readers who ask for reduced motion. Rerun after the flow or the look
// changes, so the pictures stay true:  pnpm guide-media  (writes static/guide/, which the build copies to /guide/).
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { chromium, type Page } from 'playwright-core';
import { browserTmp } from './browser-tmp.ts';

const here = new URL('..', import.meta.url).pathname;
process.env.TMPDIR = browserTmp(process.env.TMPDIR ?? `${here}../tmp/temp`);
mkdirSync(process.env.TMPDIR, { recursive: true });
const chrome =
  process.env.LAVA89_CHROME ??
  `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`;
const OUT = `${here}../static/guide`;
const FRAMES = `${here}../tmp/guide-media`;
/** The picture's size: wide enough to read the tab names, small enough to stay light. */
const W = 880;
const H = 500;
/** One tile with three tabs; Notifications, which looks unlike Home, is carried off to the right. */
const LAYOUT = {
  type: 'pane',
  id: 'guide',
  tabs: ['home', 'global', 'notifications'],
  active: 'home',
};
// The pointer, which a screenshot never shows: an arrow that follows the real pointer events, for these pictures only.
const POINTER = `<svg xmlns="http://www.w3.org/2000/svg" width="22" height="26" viewBox="0 0 22 26"><path d="M2 2v19l5-4.6 3.4 7.4 3.3-1.5-3.4-7.3H17z" fill="#fff" stroke="#111" stroke-width="1.6" stroke-linejoin="round"/></svg>`;

type Frame = { readonly file: string; readonly delay: number };

async function capture(page: Page, dir: string): Promise<{ frames: Frame[]; still: string }> {
  const frames: Frame[] = [];
  let n = 0;
  const shoot = async (delay: number): Promise<string> => {
    const file = `${dir}/${String(n++).padStart(3, '0')}.png`;
    await page.screenshot({ path: file });
    frames.push({ file, delay });
    return file;
  };
  /** Moves the pointer in `steps` frames, `delay` hundredths of a second apiece, easing in and out. */
  const glide = async (from: [number, number], to: [number, number], steps: number, delay = 4) => {
    for (let i = 1; i <= steps; i++) {
      const k = 0.5 - Math.cos((Math.PI * i) / steps) / 2;
      await page.mouse.move(from[0] + (to[0] - from[0]) * k, from[1] + (to[1] - from[1]) * k);
      await page.waitForTimeout(16);
      await shoot(delay);
    }
  };
  const tab = await page.locator('.tab[data-view="notifications"]').boundingBox();
  if (!tab) throw new Error('no Notifications tab');
  const grab: [number, number] = [tab.x + tab.width / 2, tab.y + tab.height / 2];
  const rest: [number, number] = [W * 0.48, H * 0.52];
  const edge: [number, number] = [W * 0.84, H * 0.56]; // in the outer quarter, with room for the tab's label
  await page.mouse.move(...rest);
  await shoot(110);
  await glide(rest, grab, 10);
  await page.mouse.down();
  await shoot(30);
  await glide(grab, edge, 22);
  await page.waitForSelector('.drop:not(.caret)');
  const still = await shoot(140);
  await page.mouse.up();
  await page.waitForFunction(() => document.querySelectorAll('.pane').length === 2);
  await page.waitForTimeout(250);
  await shoot(40);
  await glide(edge, [W * 0.86, H * 0.11], 6); // to the empty end of the new tile's tab row
  await shoot(220);
  return { frames, still };
}

const server = spawn(process.execPath, [`${here}scripts/serve.ts`, '--port=0'], { stdio: 'pipe' });
const base = await new Promise<string>((done, fail) => {
  server.stdout?.once('data', (data) => done(String(data).trim()));
  server.once('exit', (code) => fail(new Error(`server exited ${code}`)));
});
const browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] });
rmSync(FRAMES, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
try {
  for (const lang of ['en', 'ja'] as const)
    for (const theme of ['light', 'dark'] as const) {
      const name = `tiles-split-${lang}-${theme}`;
      const dir = `${FRAMES}/${name}`;
      mkdirSync(dir, { recursive: true });
      const ctx = await browser.newContext({
        viewport: { width: W, height: H },
        deviceScaleFactor: 1,
        colorScheme: theme,
        locale: lang === 'ja' ? 'ja-JP' : 'en-US',
        reducedMotion: 'reduce',
      });
      // Nothing leaves the machine: the mock engine answers, and anything else is refused.
      await ctx.route('**/*', (route) =>
        route.request().url().startsWith(base)
          ? route.continue()
          : route.fulfill({ status: 204, body: '' }),
      );
      await ctx.routeWebSocket('**/*', (socket) => socket.close());
      await ctx.addInitScript(
        ({ layout, pointer }) => {
          localStorage.setItem('lkjstr:mock', '{"live":false}');
          localStorage.setItem('lkjstr:layout:main', layout);
          addEventListener('DOMContentLoaded', () => {
            const arrow = document.createElement('div');
            arrow.innerHTML = pointer;
            arrow.style.cssText =
              'position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;will-change:transform';
            document.body.append(arrow);
            addEventListener(
              'pointermove',
              (e: Event) => {
                const { clientX: x, clientY: y } = e as PointerEvent;
                arrow.style.transform = `translate(${x - 2}px, ${y - 2}px)`;
              },
              true,
            );
          });
        },
        { layout: JSON.stringify(LAYOUT), pointer: POINTER },
      );
      const page = await ctx.newPage();
      await page.goto(`${base}/`);
      await page.waitForSelector('.view[data-kind="home"] .note');
      await page.waitForTimeout(900); // pictures and avatars
      const { frames, still } = await capture(page, dir);
      await ctx.close();
      const args = ['-loop', '0'];
      for (const f of frames) args.push('-delay', String(f.delay), f.file);
      const webp = ['-quality', '72', '-define', 'webp:method=6'];
      for (const cmd of [
        [...args, ...webp, `${OUT}/${name}.webp`],
        [still, ...webp, `${OUT}/${name}-still.webp`],
      ]) {
        const made = spawnSync('convert', cmd, { stdio: 'inherit' });
        if (made.status !== 0) throw new Error(`convert failed for ${name}`);
      }
      console.log(`${name}: ${frames.length} frames`);
    }
} finally {
  await browser.close();
  server.kill();
}
console.log('ok guide-media');
process.exit(0);
