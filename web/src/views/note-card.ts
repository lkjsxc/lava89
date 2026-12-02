// A note drawn small: the target of an Activity row and the note a reply or quote answers. Two lines of text, the
// author's face and name; a press opens the thread. A note that is not here yet keeps its row and a way to open it.
import type { NoteRow } from '../engine/protocol.ts';
import { fullTime, noteTime } from '../shared/format.ts';
import { h } from '../shared/h.ts';
import { getLang, t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { faceButton, how, nameButton, segments } from './parts.ts';
import type { ViewEnv } from './registry.ts';

export function compactCard(row: NoteRow, env: ViewEnv): HTMLElement {
  const pictures = row.media.length;
  const el = h(
    'div',
    { class: 'minicard', 'data-note': row.id },
    faceButton(row.author, env, 'av sm'),
    h(
      'div',
      { class: 'minibody' },
      h(
        'div',
        { class: 'minihead' },
        nameButton(row.author, env),
        h(
          'time',
          { title: fullTime(row.at) },
          noteTime(row.at, Date.now(), {
            relative: env.settings.get().relativeTime,
            lang: getLang(),
          }),
        ),
      ),
      h(
        'div',
        { class: 'minitext text' },
        row.cw !== undefined ? t('note.cw', { reason: row.cw }) : segments(row.segments, env, true),
        pictures
          ? h('span', { class: 'tholds' }, icon('image'), pictures > 1 ? pictures : null)
          : null,
      ),
    ),
  );
  const go = (e: MouseEvent): void => {
    if (String(getSelection())) return;
    if ((e.target as Element).closest('button, a')) return;
    env.open('thread', { id: row.id }, how(e));
  };
  el.addEventListener('click', go);
  el.addEventListener('auxclick', (e) => void (e.button === 1 && go(e)));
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
