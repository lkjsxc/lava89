import type { Author, ZapTarget } from '../engine/protocol.ts';
import { t } from '../shared/i18n.ts';
import { how, plainName } from './parts.ts';
import type { ViewEnv } from './registry.ts';

export function zapTargetKey(target: ZapTarget): string {
  return target.k === 'profile' ? `profile:${target.pubkey}` : `event:${target.id}`;
}

export function openZapTab(
  env: ViewEnv,
  from: HTMLElement,
  target: ZapTarget,
  author: Author,
  event?: MouseEvent,
  address?: string,
): void {
  env.open(
    'zap',
    {
      target,
      author,
      address,
      zapTarget: zapTargetKey(target),
      title: t('zap.title', { name: plainName(author) }),
    },
    { ...(event && how(event)), from },
  );
}
