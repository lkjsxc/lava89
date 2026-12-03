// The one control of muted notes in a view (muted-plan.ts): a line that says what is muted and offers Show or Hide.
// Show asks the engine to show those notes in this view only (`note.reveal`); the choice is kept with the tab, so
// the notes are asked for again when it reopens and for notes that arrive later. Nothing here edits a mute list.
import type { NoteRow, Row } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { createRowList, type ListRow } from './feed-draw.ts';
import { hasDaySeparators } from './feed-sources.ts';
import { isMutedHidden, isMutedShown, type MutedLine, modeOf, planMuted } from './muted-plan.ts';
import type { NoteImageQueue } from './note-image-queue.ts';
import { threadClass } from './note-thread.ts';
import type { ViewEnv } from './registry.ts';
import type { ThreadPart } from './thread-plan.ts';

export type MutedState = { mutedShown?: boolean };

export function createMutedView(
  kind: string,
  env: ViewEnv,
  list: HTMLElement,
  state: MutedState,
  save: () => void,
  host: { readonly rows: () => readonly Row[]; readonly sync: () => void },
) {
  const asked = new Set<string>(); // bound: the keys of the rows in the window
  const ask = (rows: readonly Row[]): void => {
    if (!state.mutedShown) return;
    for (const r of rows) {
      if (!isMutedHidden(r) || asked.has(r.key)) continue;
      asked.add(r.key);
      void env.engine.reveal?.(list, r.key, true).then((ok) => ok || asked.delete(r.key));
    }
  };
  const show = (on: boolean): void => {
    state.mutedShown = on;
    save();
    if (on) ask(host.rows());
    else {
      asked.clear();
      for (const r of host.rows())
        if (isMutedShown(r)) void env.engine.reveal?.(list, r.key, false);
    }
    host.sync();
  };
  return {
    /** What to draw: notes that arrive while Show is on are asked for, then the rows are planned. */
    plan(items: readonly ListRow[]): ListRow[] {
      ask(host.rows());
      return planMuted(modeOf(kind), items, state.mutedShown === true);
    },
    line(l: MutedLine): HTMLElement {
      const text =
        l.of === 'profile'
          ? t('muted.bar')
          : t(l.n === 1 ? 'muted.reply' : 'muted.replies', { n: l.n });
      const first = l.first as NoteRow | undefined;
      return h(
        'div',
        { class: `note hid mline${first ? threadClass(first) : ''}`, 'data-pass': '' },
        h(
          'div',
          { class: 'hline' },
          h('span', null, text),
          h('span', { 'aria-hidden': 'true' }, '·'),
          h(
            'button',
            {
              class: 'lnk',
              'data-f': l.shown ? 'muted-hide' : 'muted-show',
              onclick: (e: Event) => (e.stopPropagation(), show(!l.shown)),
            },
            t(l.shown ? 'hidden.hide' : 'hidden.show'),
          ),
        ),
      );
    },
  };
}

type FeedRows = {
  kind: string;
  env: ViewEnv;
  list: HTMLElement;
  state: MutedState & { show?: string };
  save: () => void;
  rows: () => readonly Row[];
  sync: () => void;
};

type RowRenderers = {
  thread: { env: ViewEnv; part: (part: ThreadPart) => HTMLElement } | null;
  queueImage?: NoteImageQueue;
  beforeProfileRemoval: () => void;
};

export function createMutedFeedRows(
  { kind, env, list, state, save, rows, sync }: FeedRows,
  { thread, queueImage, beforeProfileRemoval }: RowRenderers,
) {
  const { line, plan } = createMutedView(kind, env, list, state, save, { rows, sync });
  const dates = (): boolean => hasDaySeparators(kind, state.show);
  const drawn = createRowList(
    list,
    thread?.env ?? env,
    dates,
    thread?.part,
    queueImage,
    beforeProfileRemoval,
    line,
    sync,
  );
  return { drawn, plan };
}
