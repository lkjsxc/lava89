// What a zap was for, drawn the same way in Notifications, the Zaps tab and a profile's Zaps (owner Post 422653): the
// zapped post as the reference card every act uses, with its states (looking for it, not found, deleted), or one quiet
// line for a zap of a person, so a zap without a post never looks like a post that failed to show.
import type { EventContextLink } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { contextCard } from './event-context.ts';
import type { NoteImageQueue } from './note-image-queue.ts';
import type { ViewEnv } from './registry.ts';

/** Beside the amount of a zap whose recipient's wallet server could not be asked. */
export const unverified = (className: string): HTMLElement =>
  h('span', { class: className, title: t('zap.unverified.hint') }, t('zap.unverified'));

export function zapSubject(
  link: EventContextLink | undefined,
  env: ViewEnv,
  queueImage?: NoteImageQueue,
): HTMLElement {
  return h(
    'div',
    { class: 'nsrc-line' },
    link
      ? contextCard(link, env, queueImage)
      : h('div', { class: 'cline c-profile' }, h('span', { class: 'clip' }, t('zap.toProfile'))),
  );
}
