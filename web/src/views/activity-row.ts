import type { FollowingActivityRow } from '../engine/activity-types.ts';
import { attribute, moreText } from '../shared/attribution.ts';
import { type Child, h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { reactionLabel } from '../shared/reactions.ts';
import { actControls } from './act-controls.ts';
import { shortMore } from './act-short.ts';
import { contextCard } from './event-context.ts';
import { compactCard, missingCard } from './note-card.ts';
import { emojiImg, nameButton, plainName, unicodeEmoji } from './parts.ts';
import type { ViewEnv } from './registry.ts';
import { momentMenuButton, momentTime } from './their-home.ts';

const ICONS = {
  reaction: 'heart',
  repost: 'repost',
  zap: 'zap',
  reply: 'reply',
  quote: 'quote',
} as const;

function mark(row: FollowingActivityRow): Child {
  const e = row.emoji;
  if (row.type !== 'reaction' || !e) return icon(ICONS[row.type]);
  return e.url && e.emoji.startsWith(':')
    ? emojiImg(e.emoji, e.url, true, e)
    : unicodeEmoji(reactionLabel(e.emoji), true);
}
/** "Alice and 2 others reposted" / 「alice ほか2人がリポスト」 (shared/attribution.ts names the one person). */
function attribution(row: FollowingActivityRow, env: ViewEnv): Child[] {
  const who = attribute([row.actor], row.others);
  return [
    who ? nameButton(who.named, env) : '',
    h(
      'span',
      { class: 'nrest' },
      shortMore(who?.more ?? 0),
      row.type === 'reaction' || row.type === 'repost' ? '' : t(`act.did.${row.type}` as Key),
    ),
  ];
}
/** The whole sentence behind the short row, for the title. */
function sentence(row: FollowingActivityRow): string {
  const who = attribute([row.actor], row.others);
  const key =
    row.type === 'reaction' || row.type === 'repost'
      ? `act.said.${row.type}`
      : `act.did.${row.type}`;
  return `${who ? plainName(who.named) : ''}${moreText(who?.more ?? 0)}${t(key as Key)}`;
}
export function activityRow(row: FollowingActivityRow, env: ViewEnv): HTMLElement {
  const reactionOrRepost = row.type === 'reaction' || row.type === 'repost';
  const target = reactionOrRepost ? row.eventContext?.[0] : undefined;
  const moment = { actor: row.actor, at: row.at };
  return h(
    'div',
    { class: 'actrow', 'data-type': row.type, 'data-note': row.id, 'data-at': row.at },
    h('span', { class: `nmark k-${row.type}` }, mark(row)),
    h(
      'div',
      { class: 'nmain' },
      h(
        'div',
        { class: 'actwho' },
        h('span', { class: 'actline', title: sentence(row) }, attribution(row, env)),
        momentTime(moment, env, {
          latest: row.others > 0 || (row.actors?.length ?? 0) > 1,
        }),
        reactionOrRepost
          ? actControls(row.acts?.[0], env, { moment })
          : row.type === 'zap'
            ? momentMenuButton(moment, env)
            : null,
      ),
      target
        ? contextCard(target, env)
        : row.note
          ? compactCard(row.note, env)
          : missingCard(row.id, env),
    ),
  );
}
