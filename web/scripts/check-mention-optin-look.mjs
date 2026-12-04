import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { front } from './smoke-wish-support.mjs';

export async function layout(row) {
  let bounds;
  for (let i = 0; i < 20; i++) {
    await row.waitFor();
    bounds = await row.evaluate((el) => {
      const b = el.getBoundingClientRect();
      const n = el.querySelector('.mention-address-name');
      const s = el.querySelector('.mention-address-status');
      const a = el.querySelector('button');
      return {
        fit: a.getBoundingClientRect().right <= b.right + 1,
        statusFit: s.scrollWidth <= s.clientWidth + 1,
        height: a.getBoundingClientRect().height,
        clipped: n.scrollWidth > n.clientWidth,
        nowrap: getComputedStyle(a).whiteSpace === 'nowrap',
      };
    });
    if (bounds.height > 0 && bounds.nowrap) break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.ok(
    bounds.fit && bounds.statusFit && bounds.height >= 44 && bounds.nowrap,
    JSON.stringify(bounds),
  );
  return bounds;
}
export async function captureShots({
  open,
  width,
  shots,
  npub,
  longName,
  compose,
  address,
  button,
}) {
  for (const theme of ['light', 'dark'])
    for (const language of ['en', 'ja']) {
      const { context, page } = await open(width, theme, language);
      try {
        await front(page, 'compose');
        const field = compose(page);
        const text =
          language === 'ja'
            ? `プロフィールはこちらです。\n${npub}`
            : `Here is their profile.\n${npub}`;
        await field.fill(text);
        await address(page).filter({ hasText: longName }).waitFor();
        await button(page).waitFor();
        await mkdir(shots, { recursive: true });
        const shot = async (stage) => {
          const bounds = await layout(address(page));
          if (width === 390) assert.ok(bounds.clipped, 'long name should truncate');
          const name = `${shots}/${width}-${theme}-${language}-${stage}`;
          await page.screenshot({ path: `${name}.png` });
          const row = await address(page).boundingBox();
          await page.screenshot({
            path: `${name}-detail.png`,
            clip: {
              x: 0,
              y: Math.max(0, Math.floor(row.y) - 140),
              width,
              height: Math.min(
                210,
                Math.floor((width === 390 ? 844 : 900) - Math.max(0, Math.floor(row.y) - 140)),
              ),
            },
          });
        };
        await shot('before');
        await button(page).click();
        await button(page)
          .filter({ hasText: language === 'ja' ? 'メンションしない' : 'Don’t mention' })
          .waitFor();
        await shot('after');
      } finally {
        await context.close();
      }
    }
}
