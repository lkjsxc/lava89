// The Trending tab's entry in the view registry (trending.ts).
import { TRENDING_SINCE } from '../engine/trending-types.ts';
import { gated } from './gated.ts';
import { mountTrending } from './trending.ts';
import type { ViewDef } from './view-def.ts';

export const trendingView: ViewDef = {
  id: 'trending',
  share: 'own',
  title: 'view.trending',
  hint: 'view.trending.hint',
  launch: true,
  aliases: 'trending trends hot buzz popular hashtags words topics トレンド 話題 流行 バズ',
  since: TRENDING_SINCE,
  mount: gated(TRENDING_SINCE, 'trend.unsupported', mountTrending),
};
