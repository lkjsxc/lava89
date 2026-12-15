// The utility tabs shots.ts shoots in one loop, each with its own scenes, after New tab's Tools section.
import type { Page } from 'playwright-core';
import { badgesShots } from './shots-badges.ts';
import { calendarShots } from './shots-calendar.ts';
import { checkShots } from './shots-check.ts';
import { followCareShots } from './shots-follow-care.ts';
import { followPackShots } from './shots-follow-packs.ts';
import { liveShots } from './shots-live.ts';
import { trendingShots } from './shots-trending.ts';

type Scene = (name: string, path: string, act: (page: Page) => Promise<void>) => Promise<void>;

// New tab unfiltered: the everyday views, then the Tools label and its cards (docs/design.md#custom-tabs).
const newTabShots = async (scene: Scene): Promise<void> =>
  scene('newtab', '/', async (page) => {
    await page.keyboard.press('Alt+Shift+N');
    await page.locator('.ngroup:visible').scrollIntoViewIfNeeded();
  });

export const tabShots = [
  newTabShots,
  checkShots,
  followCareShots,
  followPackShots,
  trendingShots,
  calendarShots,
  liveShots,
  badgesShots,
];
