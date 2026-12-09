// Translate in a note's "…" menu: the translation stands under the original text, on this device only.
import type { NoteRow } from '../engine/protocol.ts';
import { getLang, t } from '../shared/i18n.ts';
import { readNoteState, writeNoteState } from '../shared/note-state.ts';
import type { MenuItem } from '../wm/menus.ts';
import { fullText } from './note-text.ts';
import type { ViewEnv } from './registry.ts';
import { createTranslatePanel, endPanel } from './translate-panel.ts';

const PANEL = ':scope > .nrow > .nmain > .trans';
const changed = (el: Element): boolean =>
  el.dispatchEvent(new Event('note-content-changed', { bubbles: true }));

/** The panel for one note, keeping what the reader asked for (shown, and the language they named) with the tab. */
export function translationPanel(row: NoteRow, env: ViewEnv): HTMLElement {
  const el: HTMLElement = createTranslatePanel(fullText(row), getLang(), {
    from: readNoteState(env.instance, row.id).translateFrom,
    choose: (from) => writeNoteState(env.instance, row.id, { translateFrom: from }),
    hide: () => {
      writeNoteState(env.instance, row.id, { translated: false });
      const note = el.closest('article') ?? el.parentElement;
      el.remove();
      if (note) changed(note);
    },
  });
  return el;
}

/** The panel a redrawn note carries again when its reader had asked for it. */
export function translationOf(row: NoteRow, env: ViewEnv): HTMLElement | null {
  return readNoteState(env.instance, row.id).translated && fullText(row).trim()
    ? translationPanel(row, env)
    : null;
}

/** "Translate", or "Hide translation" while one is shown. A note with no words has nothing to translate. */
export function translateItems(
  row: NoteRow,
  env: ViewEnv,
  anchor: HTMLElement,
  sep = false,
): MenuItem[] {
  if (!fullText(row).trim()) return [];
  const note = anchor.closest<HTMLElement>('article');
  const shown = note?.querySelector<HTMLElement>(PANEL);
  const run = (): void => {
    writeNoteState(env.instance, row.id, { translated: !shown });
    if (shown) {
      endPanel(shown);
      shown.remove();
      if (note) changed(note);
      return;
    }
    const main = note?.querySelector<HTMLElement>(':scope > .nrow > .nmain');
    if (!main) return;
    main.insertBefore(translationPanel(row, env), main.querySelector(':scope > .acts'));
    changed(main);
  };
  return [{ label: t(shown ? 'menu.untranslate' : 'menu.translate'), run, sep }];
}
