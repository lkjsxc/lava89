// Notifications preserve their act group while opening the terminal note when it exists.
import type { NoteRow, NotificationRow } from '../engine/protocol.ts';
import { attribute, moreText } from '../shared/attribution.ts';
import { fullTime, noteTime } from '../shared/format.ts';
import { h } from '../shared/h.ts';
import { getLang, type Key, t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { reactionLabel } from '../shared/reactions.ts';
import { actChip } from './act-context.ts';
import { renderNote } from './note.ts';
import { compactCard, missingCard } from './note-card.ts';
import { emojiImg, faceButton, how, nameButton, plainName, unicodeEmoji } from './parts.ts';
import type { ViewEnv } from './registry.ts';

const aboutAct = (row: NotificationRow) => row.target?.act ?? row.pendingAct?.act;
function headline(row: NotificationRow): Key {
  const act = aboutAct(row);
  return act && (row.type === 'reaction' || row.type === 'repost')
    ? `notif.${row.type}.${act.type === 'reaction' ? 'onReaction' : 'onRepost'}`
    : `notif.${row.type}`;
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

/** A reply or a quote is the event itself, drawn in full; the note it answers or quotes sits above it as a small card
 * (its place kept, with a way to open it, while the body is missing). */
function eventCard(row: NotificationRow, note: NoteRow, env: ViewEnv): HTMLElement {
  const ref = row.reference;
  const quoting = !!ref && note.quotes.some((q) => q.id === ref.id);
  const el = renderNote(note, env);
  if (row.unread) el.classList.add('unread');
  if (!ref) return el;
  return h(
    'div',
    { class: 'nevent' },
    h(
      'div',
      { class: 'nref' },
      h('div', { class: 'nreflabel muted' }, t(quoting ? 'notif.in.quote' : 'notif.in.reply')),
      ref.note ? compactCard(ref.note, env) : missingCard(ref.id, env),
    ),
    el,
  );
}
/** What the news is about, in full. Without it the older excerpt stays; with nothing at all, a placeholder. */
function sourceCard(row: NotificationRow, env: ViewEnv): HTMLElement | null {
  if (row.source)
    return h('div', { class: 'nsrc', 'data-source': row.source.id }, renderNote(row.source, env));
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
    if (target) env.open('thread', { id: target.id }, how(e));
    else if (first) env.open('profile', { pubkey: first.pubkey, title: plainName(first) }, how(e));
  };
  const plain = (e: Event): boolean =>
    !(e.target as Element).closest('button, a, .nsrc, .minicard');
  const el = h(
    'div',
    { class: row.unread ? 'notif unread' : 'notif' },
    h('span', { class: `nmark k-${row.type}` }, mark),
    h(
      'div',
      { class: 'nmain' },
      h(
        'div',
        { class: 'nfaces' },
        row.actors.slice(0, 6).map((a) => faceButton(a, env, 'av sm')),
        h(
          'time',
          { title: fullTime(row.at) },
          noteTime(row.at, Date.now(), {
            relative: env.settings.get().relativeTime,
            lang: getLang(),
          }),
        ),
      ),
      h('div', { class: 'nwho' }, names, moreText(rest), t(headline(row), { sats: row.sats ?? 0 })),
      row.comment ? h('div', { class: 'text' }, row.comment) : null,
    ),
    sourceCard(row, env),
  );
  el.addEventListener('click', (e) => void (plain(e) && go(e)));
  el.addEventListener('mousedown', (e) => void (e.button === 1 && plain(e) && e.preventDefault()));
  el.addEventListener('auxclick', (e) => void (e.button === 1 && plain(e) && go(e)));
  return el;
}
