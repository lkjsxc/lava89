// What a reply answers, drawn above it outside threads (docs/design.md, "Replies"): the parent and the reply read as one
// threaded pair, the parent's face joined to the reply's by the thread line. The parent is short but readable (name,
// time, three lines, a mark for pictures) and a press on it opens it. Only the direct parent; never its own parent.
// A parent that is not here is one calm line in the same place; a muted one stays behind the thread's usual Show.
import type { NoteRow, ReplyParent } from '../engine/protocol.ts';
import { fullTime, noteTime } from '../shared/format.ts';
import { h } from '../shared/h.ts';
import { getLang, type Key, t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { actChip } from './act-context.ts';
import { contextCard, directParent } from './event-context.ts';
import { faceButton, how, nameButton, plainName, segments } from './parts.ts';
import type { ViewEnv } from './registry.ts';

/** Deleted and expired notes have nothing left to open; the other states can still be looked up by id. */
const OPENABLE = new Set(['loading', 'missing', 'muted', 'error']);

export function replyParent(row: NoteRow, env: ViewEnv): HTMLElement | null {
  const parent = directParent(row);
  if (!parent || row.thread) return null; // in a thread the parent is in view
  const open = (e: MouseEvent): void => {
    e.stopPropagation();
    if (String(getSelection())) return;
    if (e.currentTarget === el && (e.target as Element).closest('button, a')) return;
    env.open('thread', { id: parent.id }, how(e));
  };
  const full = parent.state === 'ok' && parent.note;
  const el = full ? pair(full, env) : line(parent, env, open);
  el.dataset.parent = parent.id;
  el.dataset.state = parent.state;
  // The whole pair opens the parent; a line opens it only through its Open.
  if (full) {
    el.addEventListener('click', open);
    el.addEventListener('auxclick', (e) => void (e.button === 1 && open(e)));
    el.addEventListener('mousedown', (e) => void (e.button === 1 && e.preventDefault()));
  }
  return el;
}

function pair(note: NoteRow, env: ViewEnv): HTMLElement {
  const pictures = note.media.length;
  const extra = pictures || note.quotes.length;
  return h(
    'div',
    { class: 'rparent', title: t('reply.parent.open') },
    faceButton(note.author, env, 'av'),
    h(
      'div',
      { class: 'rpbody' },
      h(
        'div',
        { class: 'rphead' },
        nameButton(note.author, env),
        h(
          'time',
          { title: fullTime(note.at) },
          noteTime(note.at, Date.now(), {
            relative: env.settings.get().relativeTime,
            lang: getLang(),
          }),
        ),
      ),
      h(
        'div',
        { class: 'rptext text' },
        // A warned parent keeps its warning: the reason, never the text.
        note.cw !== undefined
          ? t('note.cw', { reason: note.cw })
          : note.selfAct
            ? actChip(note.selfAct, true)
            : note.article
              ? note.article.title
              : segments(note.segments, env, true),
        extra
          ? h(
              'span',
              { class: 'tholds' },
              icon(pictures ? 'image' : 'link'),
              pictures > 1 ? pictures : null,
            )
          : null,
      ),
      note.cw === undefined
        ? (note.eventContext ?? []).map((link) => contextCard(link, env))
        : null,
    ),
  );
}

/** One quiet line: what is known about the parent, and Open where opening can still show something. */
function line(parent: ReplyParent, env: ViewEnv, open: (e: MouseEvent) => void): HTMLElement {
  // An OK parent without its note (an embedded row) keeps the short form: whom it answers, and how it began.
  if (parent.state === 'ok')
    return h(
      'div',
      { class: 'ctx rpline' },
      icon('reply'),
      h(
        'span',
        { class: 'clip', title: `${plainName(parent.author)} ${parent.excerpt}` },
        nameButton(parent.author, env, 'name quiet'),
        ' ',
        parent.excerpt,
      ),
    );
  const can = OPENABLE.has(parent.state);
  return h(
    'div',
    { class: `ctx rpline rp-${parent.state}`, role: 'note' },
    icon('reply'),
    h('span', { class: 'clip' }, t(`reply.parent.${parent.state}` as Key)),
    can
      ? h(
          'button',
          { class: 'lnk rpopen', onclick: (e) => open(e as MouseEvent) },
          t('reply.parent.openLink'),
        )
      : null,
  );
}
