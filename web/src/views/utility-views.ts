// Small utility tabs over the reader's relays (owner Post 245043). New tab lists them last, under Tools, so the
// everyday views keep their places as tools are added. Each adds its entries here; the registry stays one line.

import { badgesView } from './badges-view.ts';
import { calendarViews } from './calendar-view.ts';
import { checkView } from './check.ts';
import { followCareView } from './follow-care.ts';
import { followPackViews } from './follow-pack.ts';
import { liveViews } from './live.ts';
import { trendingView } from './trending-view.ts';
import type { ViewDef } from './view-def.ts';
import { zapsView } from './zaps-view.ts';

export const UTILITY_VIEWS: readonly ViewDef[] = [
  zapsView,
  followCareView,
  ...followPackViews,
  trendingView,
  ...calendarViews,
  ...liveViews,
  badgesView,
  checkView,
];

const TOOLS: ReadonlySet<string> = new Set(UTILITY_VIEWS.map((v) => v.id));
export const isTool = (kind: string): boolean => TOOLS.has(kind);
