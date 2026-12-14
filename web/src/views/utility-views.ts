// Small utility tabs over the reader's relays (owner Post 245043), offered in New tab after Notifications.
// Each adds its entries here, so the registry stays one line for all of them.

import { badgesView } from './badges-view.ts';
import { calendarViews } from './calendar-view.ts';
import { followCareView } from './follow-care.ts';
import { liveViews } from './live.ts';
import { trendingView } from './trending-view.ts';
import type { ViewDef } from './view-def.ts';
import { zapsView } from './zaps-view.ts';

export const UTILITY_VIEWS: readonly ViewDef[] = [
  zapsView,
  followCareView,
  trendingView,
  ...calendarViews,
  ...liveViews,
  badgesView,
];
