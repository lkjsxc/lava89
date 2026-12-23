// A note drawn small: a quiet reference to the note a reaction or repost is on, or to one a nested context names. Two
// lines of text, the author's face and name, its pictures as small thumbnails; a press opens the thread. Reply, Repost
// and ⋯ at the end of the head act on this note's own id, never on what brought it here (owner Post 258113). A note
// that is not here yet keeps its row and a way to open it.
import type { NoteRow, Segment } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { actionRow } from './note-actions.ts';
import type { NoteImageQueue } from './note-image-queue.ts';
import { mediaGrid } from './note-media.ts';
import { faceButton, how, nameButton, plainName, segments } from './parts.ts';
import type { ViewEnv } from './registry.ts';
import { bindRowPointer } from './row-pointer.ts';
import { stampTime } from './stamp-time.ts';
import { momentTime } from './their-home.ts';

/** Reply, Repost and ⋯ for a note drawn as a reference; none for a reaction or repost drawn as one (it has its own). */
export const referenceActions = (note: NoteRow, env: ViewEnv): HTMLElement | null =>
  actionRow(note, env, false, h('div', { class: 'acts ref-acts', 'data-ref': note.id }), true);

/** A reference's pictures: the same boxes, policy and release as the note's own, drawn small, waiting in the list's
 * image lane when there is one. A warned note keeps only the mark, as its text keeps only the reason. */
export function referenceMedia(
  note: NoteRow,
  env: ViewEnv,
  queueImage?: NoteImageQueue,
): HTMLElement | null {
  if (note.cw !== undefined) return null;
  const grid = mediaGrid(note.media, env, plainName(note.author), note.id, queueImage, true);
  grid?.classList.add('refmedia');
  return grid;
}

/** `nested`: a preview inside another card, without actions. `words`: its text, when a card under it says some of it. */
export function compactCard(
  row: NoteRow,
  env: ViewEnv,
  queueImage?: NoteImageQueue,
  { nested = false, words = row.segments }: { nested?: boolean; words?: readonly Segment[] } = {},
): HTMLElement {
  const covered = row.cw !== undefined && row.media.length > 0;
  const el = h(
    'div',
    { class: 'minicard', 'data-note': row.id, 'data-link-hint': '' },
    faceButton(row.author, env, 'av sm'),
    h(
      'div',
      { class: 'minibody' },
      h(
        'div',
        { class: 'minihead' },
        nameButton(row.author, env),
        row.selfAct ? momentTime({ actor: row.author, at: row.at }, env) : stampTime(row.at, env),
        nested ? null : referenceActions(row, env),
      ),
      h(
        'div',
        { class: 'minitext text' },
        row.cw !== undefined ? t('note.cw', { reason: row.cw }) : segments(words, env, true),
        covered
          ? h(
              'span',
              { class: 'tholds' },
              icon('image'),
              row.media.length > 1 ? row.media.length : null,
            )
          : null,
      ),
      referenceMedia(row, env, queueImage),
    ),
  );
  bindRowPointer(el, 'button, a, audio, video', (event) => {
    env.open('thread', { id: row.id }, how(event));
  });
  return el;
}

/** The note is not loaded: say so, never an empty row, and open it by id when there is one. */
export function missingCard(id: string | undefined, env: ViewEnv): HTMLElement {
  return h(
    'div',
    { class: 'minicard minimissing muted' },
    h('span', { class: 'minitext' }, t('note.unloaded')),
    id
      ? h(
          'button',
          {
            class: 'btn',
            onclick: (e) => (e.stopPropagation(), env.open('thread', { id }, how(e as MouseEvent))),
          },
          t('note.unloaded.open'),
        )
      : null,
  );
}
