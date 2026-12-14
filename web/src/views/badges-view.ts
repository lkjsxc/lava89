// The Badges tab's entry in the view registry: NIP-58 badges, read-only (badges.ts).
import { mountBadges } from './badges.ts';
import { BADGES_SINCE } from './badges-feed.ts';
import { gated } from './gated.ts';
import type { ViewDef } from './view-def.ts';

export const badgesView: ViewDef = {
  id: 'badges',
  share: 'own',
  title: 'view.badges',
  hint: 'view.badges.hint',
  launch: true,
  aliases: 'badge badges award awards nip58 achievement バッジ 勲章 実績 授与',
  since: BADGES_SINCE,
  mount: gated(BADGES_SINCE, 'badges.unsupported', mountBadges),
};
