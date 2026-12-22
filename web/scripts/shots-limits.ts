// Post 346645 scenes: a bound the reader can reach is never a silent wall. The picker's custom tab ends a list cut at
// the engine's row bound with one quiet line, and says so when the list names more sets than are read (at any row
// count); a note's zap list pages older receipts with Show older zaps; a custom feed past the shared relay budget
// says why it shows nothing. A stream with more participants than faces is the `stream` scene (shots-live.ts).
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { type Scene, seed } from './shots-emoji.ts';

const VOLUME = '{"live":false,"volume":true}';
const MANY_SETS = '{"live":false,"emoji":"many-sets"}';
/** The mock's fixture feed past the relay budget (MANY_RELAYS_FEED in src/engine/mock/custom-feeds.ts). */
const MANY_RELAYS_FEED = `naddr1${'q'.repeat(60)}manyrelays`;
export const LIMIT_SCENES = ['emoji-bound', 'emoji-sets', 'zap-older', 'custom-relays'] as const;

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
    'emoji-sets',
    '/',
    async (page) => {
      await picker(page);
      const line = page.locator('.epick .egroup[data-section="custom:sets"] .enote');
      await line.waitFor();
      assert.match((await line.textContent()) ?? '', /32/);
      assert.equal(await page.locator('.epick .egroup[data-section="custom:bound"]').count(), 0);
      await page.locator('.epick .egrid').evaluate((g) => {
        const note = g.querySelector<HTMLElement>('[data-section="custom:sets"]');
        if (note) g.scrollTop = note.offsetTop - g.clientHeight / 2;
      });
    },
    MANY_SETS,
  );
  // The mock's fixture feed, opened by its address as a shared link would open it.
  await scene('custom-relays', `/open/${MANY_RELAYS_FEED}`, async (page) => {
    const notice = page.locator('.view[data-kind="custom"]:visible .custom-notices');
    await notice.filter({ hasText: /20/ }).waitFor();
  });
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
