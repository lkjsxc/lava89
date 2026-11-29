import type { NotificationType } from '../engine/protocol.ts';
import type { Key } from '../shared/i18n.ts';
import type { IconName } from '../shared/icons.ts';

export const TYPES: readonly (readonly [
  string,
  IconName,
  Key,
  readonly NotificationType[],
  readonly number[],
])[] = [
  ['reaction', 'heart', 'ntype.reaction', ['reaction'], [7]],
  ['reply', 'reply', 'ntype.reply', ['reply', 'mention'], [1, 1111]],
  ['repost', 'repost', 'ntype.repost', ['repost'], [6, 16]],
  ['zap', 'zap', 'ntype.zap', ['zap'], [9735]],
];

export const PUSH_TYPES: readonly (readonly [IconName, Key, readonly number[]])[] = [
  ...[...TYPES]
    .sort((a, b) => Number(b[0] === 'reply') - Number(a[0] === 'reply'))
    .map(([, icon, key, , kinds]) => [icon, key, kinds] as const),
  ['mail', 'view.messages', [1059]],
];
