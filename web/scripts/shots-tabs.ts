// The utility tabs shots.ts shoots in one loop, each with its own scenes.
import { badgesShots } from './shots-badges.ts';
import { calendarShots } from './shots-calendar.ts';
import { checkShots } from './shots-check.ts';
import { followCareShots } from './shots-follow-care.ts';
import { liveShots } from './shots-live.ts';
import { trendingShots } from './shots-trending.ts';

export const tabShots = [
  checkShots,
  followCareShots,
  trendingShots,
  calendarShots,
  liveShots,
  badgesShots,
];
