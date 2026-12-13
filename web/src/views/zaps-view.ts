// The Zaps tab's entry in the view registry: a feed of the `zaps` source with its own head (zap-flow.ts).
import { mountFeed } from './feed.ts';
import { gated } from './gated.ts';
import type { ViewDef } from './view-def.ts';
import { ZAPS_SINCE } from './zap-flow.ts';

export const zapsView: ViewDef = {
  id: 'zaps',
  share: 'own',
  title: 'view.zaps',
  hint: 'view.zaps.hint',
  launch: true,
  aliases: 'zap flow stream lightning sats tips nip57 ザップ 投げ銭 流れ',
  since: ZAPS_SINCE,
  mount: gated(ZAPS_SINCE, 'zaps.unsupported', (el, env) => mountFeed(el, env, 'zaps')),
};
