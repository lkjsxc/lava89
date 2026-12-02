// The Custom emoji tab: its New tab entry, the discovery list (saved and unsaved sets), a set's detail, and the search
// and direct-lookup states. Each scene checks what it is meant to prove on the mock engine's fixture sets.
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';

export const EMOJI_TAB_SCENES = [
  'emoji-tab-new',
  'emoji-tab-list',
  'emoji-tab-detail',
  'emoji-tab-search',
  'emoji-tab-lookup',
] as const;
type Scene = (name: string, path: string, act: (page: Page) => Promise<void>) => Promise<void>;
const view = '.view[data-kind="emojis"]:visible';

export async function emojiTabShots(
  scene: Scene,
  launch: (word: string, kind: string) => (page: Page) => Promise<void>,
  lang: 'en' | 'ja',
): Promise<void> {
  const word = lang === 'ja' ? 'カスタム絵文字' : 'Custom emoji';
  const open = async (page: Page): Promise<void> => {
    await launch(word, 'emojis')(page);
    await page.locator(`${view} .ecat-card`).first().waitFor();
  };
  await scene('emoji-tab-new', '/', async (page) => {
    await page.keyboard.press('Alt+Shift+N');
    await page.keyboard.type(word);
    await page.locator('.ncard > b').getByText(word, { exact: true }).first().waitFor();
  });
  await scene('emoji-tab-list', '/', async (page) => {
    await open(page);
    assert.equal(await page.locator(`${view} .ecat-card`).count(), 3, 'two saved sets and Cats');
    assert.equal(await page.locator(`${view} .ecat-chip`).count(), 2, 'two sets are marked saved');
  });
  await scene('emoji-tab-detail', '/', async (page) => {
    await open(page);
    await page.locator(`${view} .ecat-card`, { hasText: 'Cats' }).click();
    await page.locator(`${view} .ecat-cell`).first().waitFor();
    assert.equal(await page.locator(`${view} .ecat-cell`).count(), 2, 'cat-wave and cat-sleep');
  });
  await scene('emoji-tab-search', '/', async (page) => {
    await open(page);
    await page.locator(`${view} input`).fill('cat-wave');
    await page.waitForFunction(
      () => document.querySelectorAll('.view[data-kind="emojis"] .ecat-card').length === 1,
    );
  });
  await scene('emoji-tab-lookup', '/', async (page) => {
    await open(page);
    await page.locator(`${view} input`).fill(`30030:${'0'.repeat(64)}:missing`);
    await page.locator(`${view} .fstate`).waitFor();
    assert.equal(await page.locator(`${view} .ecat-card`).count(), 0, 'nothing is invented');
  });
}
