// "Alice and 2 others reposted" / 「alice ほか2人がリポスト」: one name, how many others, what they did.
// Local to Activity and notifications; lava89-post-ui had not landed its own formatter when this was written.
import type { Author } from '../engine/protocol.ts';
import type { Child } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import { nameButton } from './parts.ts';
import type { ViewEnv } from './registry.ts';

export type ActType = 'reaction' | 'repost' | 'zap' | 'reply' | 'quote';
export const attribution = (
  first: Author,
  others: number,
  type: ActType,
  env: ViewEnv,
): Child[] => [
  nameButton(first, env),
  others > 0 ? t(others === 1 ? 'ctx.other' : 'ctx.others', { n: others }) : '',
  t(`act.did.${type}` as Key),
];
