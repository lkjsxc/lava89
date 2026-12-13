// Live tab captures (design.md#live): the directory, a stream that this browser cannot play inside lava89 (HLS in
// Chromium), and a stream whose playback fails, each with its chat beside it.
import type { Page } from 'playwright-core';

type Scene = (name: string, path: string, act: (page: Page) => Promise<void>) => Promise<void>;
type Launch = (word: string, kind: string) => (page: Page) => Promise<void>;

export async function liveShots(scene: Scene, launch: Launch, lang: 'ja' | 'en'): Promise<void> {
  const live = launch(lang === 'ja' ? 'ライブ' : 'Live', 'live');
  const open = (nth: number) => async (page: Page) => {
    await live(page);
    await page.locator('.view[data-kind="live"]:visible .lrow .ltitle').nth(nth).click();
    await page.locator('.view[data-kind="stream"]:visible .lplayer').waitFor();
  };
  await scene('live', '/', live);
  await scene('stream', '/', async (page) => {
    await open(0)(page);
    await page.locator('.view[data-kind="stream"]:visible .lchat').first().waitFor();
  });
  await scene('stream-failed', '/', async (page) => {
    await open(2)(page);
    await page.locator('.view[data-kind="stream"]:visible .lplay').click();
    await page
      .locator('.view[data-kind="stream"]:visible .lover .lacts')
      .waitFor({ timeout: 25_000 });
  });
}
