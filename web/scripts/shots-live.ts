// Live tab captures (design.md#live): the directory, a stream that this browser cannot play inside lava89 (HLS in
// Chromium), one whose host is only named by another publisher, and a stream whose playback fails, each with its chat.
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
    // Six faces, then the rest the engine counted (participantCount 47 in the mock).
    await page.locator('.view[data-kind="stream"]:visible .lpeople .lmore').waitFor();
  });
  await scene('stream-claimed', '/', async (page) => {
    await open(1)(page);
    await page.locator('.view[data-kind="stream"]:visible .lhost .lvia').waitFor();
  });
  await scene('stream-failed', '/', async (page) => {
    await open(2)(page);
    await page.locator('.view[data-kind="stream"]:visible .lplay').click();
    await page
      .locator('.view[data-kind="stream"]:visible .lover .lacts')
      .waitFor({ timeout: 25_000 });
  });
}
