// The engine owns resolution, cycle detection, identity and budget. Reuse the
// existing compact cards and reference states; no independent lookups here.
// One look for a nested event in every view (owner, 2026-12-03 「理論上は再帰的に表現できるけど、場面によっては…これだけしか
// 表示してないよー」): the first level is a compact card, deeper ones a quiet rule inside it (people.css); where a view's
// depth budget ends, a plain "…" says there is more and opens it. Unavailable states are one short line too.
import type { EventContextLink, NoteRow, ReplyParent, Segment } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import { refId } from '../shared/note-id.ts';
import { wordsBeside } from '../shared/reading-order.ts';
import { actWords } from './act-context.ts';
import { actControls } from './act-controls.ts';
import { compactCard } from './note-card.ts';
import type { NoteImageQueue } from './note-image-queue.ts';
import { how } from './parts.ts';
import type { ViewEnv } from './registry.ts';

export function directParent(row: NoteRow): ReplyParent | undefined {
  if (row.eventContextRoot && row.eventContextRoot !== row.id) return row.replyTo;
  const parent = row.eventContext?.find((edge) => edge.relation === 'reply');
  if (!parent || parent.state === 'cut' || parent.state === 'cycle') return row.replyTo;
  return parent.state === 'ok'
    ? { id: parent.id, state: 'ok', author: parent.note.author, excerpt: '', note: parent.note }
    : { id: parent.id, state: parent.state };
}

/** States that can still be looked up by id; deleted and expired have nothing left to open. */
const OPENABLE = new Set(['cut', 'loading', 'missing', 'muted', 'error']);

/** Where the shown context stops: one faint line, never a box. A cut says only that there is more, and opens it. */
export function contextLine(
  id: string,
  state: Exclude<EventContextLink['state'], 'ok'>,
  env: ViewEnv,
): HTMLElement {
  const go = (e: MouseEvent): void => {
    e.stopPropagation();
    env.open('thread', { id }, how(e));
  };
  const open = OPENABLE.has(state);
  // A deliberate depth cut is a plain ellipsis (owner, 2026-12-03 04:56: 「普通に...とかでいいな」), named for readers
  // and the tooltip; the states that say something about the event keep their words.
  if (state === 'cut') {
    const label = t('embed.deep');
    return h(
      'div',
      { class: 'cline c-cut', 'data-context-id': id, 'data-context-state': state },
      h(
        'button',
        { class: 'lnk', title: label, 'aria-label': label, onclick: (e) => go(e as MouseEvent) },
        '…',
      ),
    );
  }
  return h(
    'div',
    { class: `cline c-${state}`, 'data-context-id': id, 'data-context-state': state },
    h('span', { class: 'clip' }, t(`embed.${state}` as Key)),
    open
      ? h(
          'button',
          { class: 'lnk', onclick: (e) => go(e as MouseEvent) },
          t('reply.parent.openLink'),
        )
      : null,
  );
}

/** The words of a note whose own quotes are drawn as cards under it, without the links those cards replace. */
export function contextWords(note: NoteRow): readonly Segment[] {
  const shown = new Set(note.eventContext?.filter((e) => e.state === 'ok').map((e) => e.id));
  // A nested note's own words carry no resolved posts, so the id is read from the reference itself.
  return wordsBeside(note.segments, (s) => {
    const id = s.k === 'ref' && !s.written ? (s.quote?.id ?? refId(s.bech32)) : undefined;
    return id !== undefined && shown.has(id);
  });
}

/** `nested`: inside another card. There it is a preview only: face, name, time and words, with no actions of its own
 * (owner Post 370888: they pushed the name out and stuck out over the edge). */
export function contextCard(
  link: EventContextLink,
  env: ViewEnv,
  queueImage?: NoteImageQueue,
  nested = false,
): HTMLElement {
  if (link.state !== 'ok') return contextLine(link.id, link.state, env);
  const note = link.note;
  const el = compactCard(note, env, queueImage, { nested, words: contextWords(note) });
  // Nested cards are not top-level feed rows or thread-focus anchors.
  delete el.dataset.note;
  el.dataset.contextId = link.id;
  el.dataset.contextState = 'ok';
  const body = el.querySelector('.minibody');
  if (body && note.cw === undefined) {
    if (note.selfAct) {
      // The act and what can be done with it share one line, as on every act row.
      body.querySelector('.minitext')?.replaceChildren(
        ...actWords(note.selfAct).filter((el) => el !== null),
        ...(nested
          ? []
          : [
              actControls(note.selfAct, env, {
                placement: 'line',
                moment: { actor: note.author, at: note.at },
              }),
            ]),
      );
    } else if (note.article) {
      const text = body.querySelector('.minitext');
      text?.replaceChildren(note.article.title);
    } else if (note.face?.form === 'empty') {
      const text = body.querySelector('.minitext');
      text?.replaceChildren(note.face.alt ?? t('generic.empty'));
    }
    for (const next of note.eventContext ?? [])
      body.append(contextCard(next, env, queueImage, true));
  }
  el.addEventListener('click', (e) => e.stopPropagation());
  el.addEventListener('auxclick', (e) => e.stopPropagation());
  return el;
}
