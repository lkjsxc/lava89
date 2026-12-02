// Notifications preserve their act group while opening the terminal note when it exists.
import type { NoteRow, NotificationRow, ReplyParent } from '../engine/protocol.ts';
import { attribute, moreText } from '../shared/attribution.ts';
import { fullTime, noteTime } from '../shared/format.ts';
import { type Child, h } from '../shared/h.ts';
import { getLang, type Key, t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { reactionLabel } from '../shared/reactions.ts';
import { actChip } from './act-context.ts';
import { actControls } from './act-controls.ts';
import { shortMore, shortTarget } from './act-short.ts';
import { contextCard } from './event-context.ts';
import { renderNote } from './note.ts';
import { missingCard } from './note-card.ts';
import { emojiImg, faceButton, how, nameButton, plainName, unicodeEmoji } from './parts.ts';
import type { ViewEnv } from './registry.ts';

/** The act this act is on: from the old target fields, else from the exact context (its first edge's own act). */
const aboutAct = (row: NotificationRow) =>
  row.target?.act ??
  row.pendingAct?.act ??
  (row.eventContext?.[0]?.state === 'ok' ? row.eventContext[0].note.selfAct : undefined);
/** The short words after the name; none for a reaction or repost of a note, where the icon and the excerpt say it. */
function headline(row: NotificationRow): Key | null {
  const act = aboutAct(row);
  if (row.type !== 'reaction' && row.type !== 'repost') return `notif.${row.type}`;
  return act ? `notif.${row.type}.${act.type === 'reaction' ? 'onReaction' : 'onRepost'}` : null;
}
/** The whole sentence behind a short row: the title and the accessible name of what the row shows. */
function said(row: NotificationRow): Key {
  if (row.type !== 'reaction' && row.type !== 'repost') return `notif.${row.type}`;
  const act = aboutAct(row);
  return `notif.said.${row.type}${act ? `.on${act.type === 'reaction' ? 'Reaction' : 'Repost'}` : ''}` as Key;
}
/** What follows the name: the short words, or for an act on an act the target word that a short row shrinks to a mark. */
function tail(row: NotificationRow): Child {
  const key = headline(row);
  if (!key) return '';
  const words = t(key, { sats: row.sats ?? 0 });
  const act = row.type === 'reaction' || row.type === 'repost' ? aboutAct(row) : undefined;
  return act ? shortTarget(words, act) : words;
}
function targetLine(row: NotificationRow, env: ViewEnv): HTMLElement | null {
  const target = row.target;
  if (target) {
    // Older engines can return an intermediate reaction as the target. Do not quote its token.
    const excerpt =
      !target.act && /^(?:[+-]|:[a-z0-9_]+:)$/i.test(target.excerpt.trim()) ? '' : target.excerpt;
    if (!target.act && !excerpt) return null;
    return h(
      'button',
      {
        class: target.act ? 'excerpt muted act-target' : 'excerpt muted clip',
        title: excerpt || null,
        onclick: (e) => env.open('thread', { id: target.id }, how(e as MouseEvent)),
      },
      target.act ? actChip(target.act) : null,
      target.act ? h('span', { class: 'clip', title: excerpt || null }, excerpt) : excerpt,
    );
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
function eventCard(row: NotificationRow, note: NoteRow, env: ViewEnv): HTMLElement {
  const ref = row.reference;
  const parent: ReplyParent | undefined =
    (note.replyTo?.state === 'ok' ? note.replyTo : undefined) ??
    (ref?.kind !== 'reply'
      ? undefined
      : ref.state === 'ok'
        ? { id: ref.id, state: 'ok', author: ref.note.author, excerpt: '', note: ref.note }
        : { id: ref.id, state: ref.state }) ??
    note.replyTo;
  const el = renderNote(parent === note.replyTo ? note : { ...note, replyTo: parent }, env);
  // The reply is the news; the note it answers stands back (notes.css: smaller face, a gap before the reply).
  el.classList.add('nreply');
  if (row.unread) el.classList.add('unread');
  return el;
}
/** What the news is about, as the timeline draws it (its parent included). Without it the older excerpt stays; with nothing at all, a placeholder. */
function sourceCard(row: NotificationRow, env: ViewEnv): HTMLElement | null {
  if (row.source)
    return h('div', { class: 'nsrc', 'data-source': row.source.id }, renderNote(row.source, env));
  const exact = row.eventContext?.[0];
  if (exact) return h('div', { class: 'nsrc-line' }, contextCard(exact, env));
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
export function renderNotification(row: NotificationRow, env: ViewEnv): HTMLElement {
  const event = row.source ?? row.note;
  if (event && (row.type === 'mention' || row.type === 'reply')) return eventCard(row, event, env);
  const who = attribute(row.actors, row.others);
  const names = who ? nameButton(who.named, env) : '';
  const rest = who?.more ?? 0;
  const mark =
    row.type === 'reaction' && row.emoji
      ? row.emoji.url && row.emoji.emoji.startsWith(':')
        ? emojiImg(row.emoji.emoji, row.emoji.url, true, row.emoji)
        : unicodeEmoji(reactionLabel(row.emoji.emoji), true)
      : icon(row.type === 'repost' ? 'repost' : row.type === 'zap' ? 'zap' : 'user');
  const target = row.target;
  const first = row.actors[0];
  const go = (e: MouseEvent): void => {
    if (String(getSelection())) return; // selecting text is not a press
    if (row.sourceId || target) env.open('thread', { id: row.sourceId ?? target?.id }, how(e));
    else if (first) env.open('profile', { pubkey: first.pubkey, title: plainName(first) }, how(e));
  };
  const plain = (e: Event): boolean =>
    !(e.target as Element).closest('button, a, .nsrc, .minicard');
  const el = h(
    'div',
    { class: row.unread ? 'notif unread' : 'notif', 'data-type': row.type },
    h('span', { class: `nmark k-${row.type}` }, mark),
    h(
      'div',
      { class: 'nmain' },
      h(
        'div',
        { class: 'nfaces' },
        row.actors.slice(0, 3).map((a) => faceButton(a, env, 'av sm')),
        h(
          'div',
          {
            class: 'nwho',
            title: `${who ? plainName(who.named) : ''}${moreText(rest)}${t(said(row), { sats: row.sats ?? 0 })}`,
          },
          names,
          h('span', { class: 'nrest' }, shortMore(rest), tail(row)),
        ),
        h(
          'time',
          { title: fullTime(row.at) },
          noteTime(row.at, Date.now(), {
            relative: env.settings.get().relativeTime,
            lang: getLang(),
          }),
        ),
        // The newest named actor's own act, so a reaction or repost can itself be reacted to or reposted.
        row.type === 'reaction' || row.type === 'repost'
          ? actControls(row.acts?.[Math.max(0, row.actors.indexOf(who?.named as never))], env)
          : null,
      ),
      row.comment ? h('div', { class: 'text' }, row.comment) : null,
    ),
    sourceCard(row, env),
  );
  el.addEventListener('click', (e) => void (plain(e) && go(e)));
  el.addEventListener('mousedown', (e) => void (e.button === 1 && plain(e) && e.preventDefault()));
  el.addEventListener('auxclick', (e) => void (e.button === 1 && plain(e) && go(e)));
  return el;
}
