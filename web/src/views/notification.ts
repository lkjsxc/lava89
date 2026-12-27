// Notifications preserve their act group while opening the terminal note when it exists.
import type { NoteRow, NotificationRow, ReplyParent } from '../engine/protocol.ts';
import { attribute, moreText } from '../shared/attribution.ts';
import { type Child, h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import { actChip } from './act-context.ts';
import { actControls } from './act-controls.ts';
import { actFrame, actMark, sourceNote } from './act-frame.ts';
import { shortMore, shortTarget, shortZap } from './act-short.ts';
import { contextCard } from './event-context.ts';
import { renderNote } from './note.ts';
import { missingCard } from './note-card.ts';
import type { NoteImageQueue } from './note-image-queue.ts';
import { quoteCard } from './note-quote.ts';
import { how, nameButton, plainName } from './parts.ts';
import type { ViewEnv } from './registry.ts';
import { bindRowPointer } from './row-pointer.ts';
import { unverified, zapSubject } from './zap-subject.ts';

/** The act this act is on: from the old target fields, else from the exact context (its first edge's own act). */
const aboutAct = (row: NotificationRow) =>
  row.target?.act ??
  row.pendingAct?.act ??
  (row.eventContext?.[0]?.state === 'ok' ? row.eventContext[0].note.selfAct : undefined);
/** The short words after the name; none for a reaction or repost of a note, where the icon and the excerpt say it. */
const ON = { reaction: 'onReaction', repost: 'onRepost', zap: 'onZap' } as const;
function headline(row: NotificationRow): Key | null {
  const act = aboutAct(row);
  if (row.type !== 'reaction' && row.type !== 'repost') return `notif.${row.type}`;
  return act ? `notif.${row.type}.${ON[act.type]}` : null;
}
/** The whole sentence behind a short row: the title and the accessible name of what the row shows. */
function said(row: NotificationRow): Key {
  if (row.type !== 'reaction' && row.type !== 'repost') return `notif.${row.type}`;
  const act = aboutAct(row);
  return `notif.said.${row.type}${act ? `.${ON[act.type]}` : ''}` as Key;
}
const isUnverified = (row: NotificationRow): boolean =>
  row.zapReceipt?.verification === 'unverified';
/** What follows the name: the short words, or for an act on an act the target word that a short row shrinks to a mark. */
function tail(row: NotificationRow): Child {
  const key = headline(row);
  if (!key) return '';
  const words = t(key, { sats: row.sats ?? 0 });
  if (row.type === 'zap')
    return h(
      'span',
      null,
      shortZap(words, row.sats ?? 0),
      isUnverified(row) ? unverified('zunv') : null,
    );
  const act = row.type === 'reaction' || row.type === 'repost' ? aboutAct(row) : undefined;
  return act ? shortTarget(words, act) : words;
}
function targetLine(row: NotificationRow, env: ViewEnv): HTMLElement | null {
  const target = row.target;
  if (target) {
    // Older engines can return an intermediate reaction as the target. Do not quote its token.
    const excerpt =
      !target.act && !target.quote && /^(?:[+-]|:[a-z0-9_]+:)$/i.test(target.excerpt.trim())
        ? ''
        : target.excerpt;
    if (!target.act && !excerpt && !target.quote) return null;
    const text = excerpt || (target.quote ? t('notif.target.quote') : '');
    const line = h(
      'button',
      {
        class: target.act ? 'excerpt muted act-target' : 'excerpt muted clip',
        title: text || null,
        onclick: (e) => env.open('thread', { id: target.id }, how(e as MouseEvent)),
      },
      target.act ? actChip(target.act) : null,
      target.act ? h('span', { class: 'clip', title: text || null }, text) : text,
    );
    return target.quote ? h('div', null, line, quoteCard(target.quote, env, target.id)) : line;
  }
  const pending = row.pendingAct;
  if (!pending) return null;
  const key =
    pending.state === 'loading'
      ? 'act.note.pending'
      : pending.state === 'failed'
        ? 'quote.error'
        : 'act.note.missing';
  return h(
    'div',
    { class: 'excerpt muted act-target' },
    actChip(pending.act, true),
    h('span', { class: 'clip', title: t(key) }, t(key)),
  );
}

/** A reply, mention or quote is the event itself, drawn as the timeline draws it: a reply with the note it answers
 * above it (note-parent.ts), a quote with its quoted card inside. The engine names the parent in `reference` as well as
 * in `note.replyTo`; the note's own is used, the reference only fills it in when the note lacks it. */
function eventCard(
  row: NotificationRow,
  note: NoteRow,
  env: ViewEnv,
  lazyReferences?: boolean,
  queueImage?: NoteImageQueue,
): HTMLElement {
  const ref = row.reference;
  const parent: ReplyParent | undefined =
    (note.replyTo?.state === 'ok' ? note.replyTo : undefined) ??
    (ref?.kind !== 'reply'
      ? undefined
      : ref.state === 'ok'
        ? { id: ref.id, state: 'ok', author: ref.note.author, excerpt: '', note: ref.note }
        : { id: ref.id, state: ref.state }) ??
    note.replyTo;
  const el = renderNote(parent === note.replyTo ? note : { ...note, replyTo: parent }, env, false, {
    lazyReferences,
    queueImage,
  });
  // A reply uses the ordinary note layout; only its notification state differs.
  if (row.unread) el.classList.add('unread');
  return el;
}
/** What the news is about, as the timeline draws it (its parent included). Without it the older excerpt stays; with
 * nothing at all, a placeholder that opens it by id. A zap sent to the reader's profile is about no event: one quiet
 * line says so (owner Post 422653), with no card to wait for (owner Post 352180). */
function sourceCard(
  row: NotificationRow,
  env: ViewEnv,
  lazyReferences?: boolean,
  queueImage?: NoteImageQueue,
): HTMLElement | null {
  if (row.type === 'zap' && row.zapReceipt?.target.k === 'profile')
    return zapSubject(undefined, env);
  if (row.source) return sourceNote(row.source, env, lazyReferences, queueImage);
  const exact = row.eventContext?.[0];
  if (exact && !row.target?.quote)
    return h('div', { class: 'nsrc-line' }, contextCard(exact, env, queueImage));
  const line = targetLine(row, env);
  if (line) return h('div', { class: 'nsrc-line' }, line);
  return h(
    'div',
    { class: 'nsrc-line' },
    missingCard(row.sourceId ?? row.target?.id ?? row.reference?.id, env),
  );
}

/** "A and B reacted to your note": each person opens their profile; a press anywhere else opens what the news
 * is about, as on a note. */
export function renderNotification(
  row: NotificationRow,
  env: ViewEnv,
  lazyReferences?: boolean,
  queueImage?: NoteImageQueue,
): HTMLElement {
  const event = row.source ?? row.note;
  if (event && (row.type === 'mention' || row.type === 'reply'))
    return eventCard(row, event, env, lazyReferences, queueImage);
  const who = attribute(row.actors, row.others);
  const rest = who?.more ?? 0;
  const target = row.target;
  const first = row.actors[0];
  const moment = { actor: first, at: row.at };
  const go = (e: MouseEvent): void => {
    if (row.sourceId || target) env.open('thread', { id: row.sourceId ?? target?.id }, how(e));
    else if (first) env.open('profile', { pubkey: first.pubkey, title: plainName(first) }, how(e));
  };
  const el = actFrame(
    {
      className: row.unread ? 'notif unread' : 'notif',
      type: row.type,
      mark: actMark(row.type === 'reply' ? 'mention' : row.type, row.emoji),
      actors: row.actors,
      who: [
        who ? nameButton(who.named, env) : '',
        h('span', { class: 'nrest' }, shortMore(rest), tail(row)),
      ],
      said: `${who ? plainName(who.named) : ''}${moreText(rest)}${t(said(row), { sats: row.sats ?? 0 })}${isUnverified(row) ? ` · ${t('zap.unverified')}` : ''}`,
      moment,
      latest: row.actors.length + row.others > 1,
      // The newest named actor's own act, so it can itself be answered. An anonymous zap names nobody: no controls.
      controls:
        row.type === 'reaction' || row.type === 'repost' || (row.type === 'zap' && row.acts?.[0])
          ? actControls(row.acts?.[Math.max(0, row.actors.indexOf(who?.named as never))], env, {
              moment,
            })
          : null,
      comment: row.comment,
      source: sourceCard(row, env, lazyReferences, queueImage),
    },
    env,
  );
  bindRowPointer(el, 'button, a, .nsrc, .minicard, .quote', go);
  return el;
}
