// Post 346645 scenes: a bound the reader can reach is never a silent wall. The picker's custom tab ends a list cut at
// the engine's row bound with one quiet line; a note's zap list pages older receipts with Show older zaps.
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { type Scene, seed } from './shots-emoji.ts';

const VOLUME = '{"live":false,"volume":true}';
export const LIMIT_SCENES = ['emoji-bound', 'zap-older'] as const;

async function picker(page: Page): Promise<void> {
  await seed(page);
  await page.keyboard.press('n');
  await page.locator('.view[data-kind="compose"]:visible .icon:has(.i-smile)').first().click();
  await page.locator('.epick .egroup[data-section="cat:0"] .ecell').first().waitFor();
}

export async function limitShots(scene: Scene): Promise<void> {
  await scene(
    'emoji-bound',
    '/',
    async (page) => {
      await picker(page);
      const big = page.locator('.epick .egroup[data-section$=":big"] .ecell');
      await big.nth(1000).waitFor();
      const line = page.locator('.epick .egroup[data-section="custom:bound"] .enote');
      await line.scrollIntoViewIfNeeded();
      assert.match((await line.textContent()) ?? '', /4,096/);
      await page.locator('.epick .egrid').evaluate((g) => {
        const note = g.querySelector<HTMLElement>('[data-section="custom:bound"]');
        if (note) g.scrollTop = note.offsetTop - g.clientHeight / 2;
      });
    },
    VOLUME,
  );
  await scene(
    'zap-older',
    '/',
    async (page) => {
      const zapped = page.locator('.note button:has(.i-zap)').filter({ hasText: /\d/ }).first();
      await zapped.click();
      const zap = page.locator('.view[data-kind="zap"]:visible');
      await zap.locator('.zap-receipt').nth(31).waitFor();
      const older = zap.locator('.zap-older');
      assert.equal(await zap.locator('.zap-receipt').count(), 32);
      await older.click();
      await zap.locator('.zap-receipt').nth(63).waitFor();
      await older.scrollIntoViewIfNeeded();
    },
    VOLUME,
  );
}
