// A Following Activity row is a notification's act row (act-frame.ts, owner Post 258132): the same mark, faces,
// sentence, time and controls, then what the act is about as the timeline draws it. A reaction, repost or zap shows the
// note itself; a reply or quote shows the followed person's own post, with the note it answers above it or the note
// it quotes inside. An act on an act keeps its nested act card; what cannot be shown is one calm line.
import type { FollowingActivityRow } from '../engine/activity-types.ts';
import type { NoteRow, ReplyParent } from '../engine/protocol.ts';
import { attribute, moreText } from '../shared/attribution.ts';
import { type Child, h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import { actControls } from './act-controls.ts';
import { actFrame, actMark, sourceNote } from './act-frame.ts';
import { shortMore } from './act-short.ts';
import { contextCard } from './event-context.ts';
import { missingCard } from './note-card.ts';
import type { NoteImageQueue } from './note-image-queue.ts';
import { how, nameButton, plainName } from './parts.ts';
import type { ViewEnv } from './registry.ts';
import { bindRowPointer } from './row-pointer.ts';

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
/** The followed person's reply with the note it answers above it, as a reply is drawn on Home. */
function replySource(source: NoteRow, target: NoteRow | undefined): NoteRow {
  if (source.replyTo?.state === 'ok' && source.replyTo.note) return source;
  const parent: ReplyParent | undefined = target
    ? { id: target.id, state: 'ok', author: target.author, excerpt: '', note: target }
    : source.replyTo;
  return parent === source.replyTo ? source : { ...source, replyTo: parent };
}
/** What the act is about. `id` is the note the row stands for; the exact first edge says whether the act is on it. */
function about(
  row: FollowingActivityRow,
  env: ViewEnv,
  lazyReferences?: boolean,
  queueImage?: NoteImageQueue,
): HTMLElement {
  if (row.type === 'reply' || row.type === 'quote') {
    if (row.source)
      return sourceNote(
        row.type === 'reply' ? replySource(row.source, row.note) : row.source,
        env,
        lazyReferences,
        queueImage,
      );
  } else {
    // The exact edge is what the act is on. Only when it is this very note, shown, is the note drawn in full; an act
    // on an act keeps the act's own card and controls, and an edge that cannot be shown says why in one line, even
    // when the note further down is visible (never retarget a muted or missing act to it).
    const exact = row.eventContext?.[0];
    if (exact && (exact.state !== 'ok' || exact.note.selfAct || exact.id !== row.id))
      return h('div', { class: 'nsrc-line' }, contextCard(exact, env, queueImage));
  }
  // The repost attribution and its controls appear once, in the row's own line (as in Notifications).
  const note =
    row.type === 'repost' && row.note ? { ...row.note, repostedBy: undefined } : row.note;
  if (note) return sourceNote(note, env, lazyReferences, queueImage);
  return h('div', { class: 'nsrc-line' }, missingCard(row.id, env));
}
export function activityRow(
  row: FollowingActivityRow,
  env: ViewEnv,
  lazyReferences?: boolean,
  queueImage?: NoteImageQueue,
): HTMLElement {
  const moment = { actor: row.actor, at: row.at };
  const el = actFrame(
    {
      className: 'notif actrow',
      type: row.type,
      mark: actMark(row.type, row.emoji),
      actors: row.actors?.length ? row.actors : [row.actor],
      who: attribution(row, env),
      said: sentence(row),
      moment,
      latest: row.others > 0 || (row.actors?.length ?? 0) > 1,
      controls:
        row.type === 'reaction' || row.type === 'repost' || (row.type === 'zap' && row.acts?.[0])
          ? actControls(row.acts?.[0], env, { moment })
          : null,
      source: about(row, env, lazyReferences, queueImage),
      data: { note: row.id, at: row.at },
    },
    env,
  );
  // As on a notification, a press anywhere else on the row opens what it is about.
  const open = row.source?.id ?? row.id;
  bindRowPointer(el, 'button, a, .nsrc, .minicard, .quote', (e) =>
    env.open('thread', { id: open }, how(e)),
  );
  return el;
}
