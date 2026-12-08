// Translate in a note's "…" menu: the translation stands under the original text, on this device only.
import type { NoteRow } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { getLang, t } from '../shared/i18n.ts';
import { readNoteState, writeNoteState } from '../shared/note-state.ts';
import {
  languageName,
  type Translated,
  translatedBefore,
  translateText,
} from '../shared/translate.ts';
import type { MenuItem } from '../wm/menus.ts';
import { fullText } from './note-text.ts';
import type { ViewEnv } from './registry.ts';

const PANEL = ':scope > .nrow > .nmain > .trans';
const changed = (el: Element): boolean =>
  el.dispatchEvent(new Event('note-content-changed', { bubbles: true }));

function line(words: string, ...controls: HTMLElement[]): HTMLElement {
  return h('div', { class: 'tline' }, h('span', null, words), ...controls);
}

/** The panel for one note. It translates as soon as it is made, and redraws itself as the answer comes. */
export function translationPanel(row: NoteRow, env: ViewEnv): HTMLElement {
  const lang = getLang();
  const text = fullText(row);
  const el = h('div', { class: 'trans', 'aria-live': 'polite' });
  const hide = (): HTMLElement =>
    h(
      'button',
      {
        class: 'lnk',
        onclick: (e: Event) => {
          e.stopPropagation();
          writeNoteState(env.instance, row.id, { translated: false });
          const note = el.closest('article') ?? el.parentElement;
          el.remove();
          if (note) changed(note);
        },
      },
      t('translate.hide'),
    );
  const name = (tag: string): string => languageName(tag, lang);
  const draw = (r: Translated | { k: 'working'; loaded?: number }): void => {
    const retry = h(
      'button',
      { class: 'lnk', onclick: (e: Event) => (e.stopPropagation(), void run()) },
      t('translate.retry'),
    );
    el.replaceChildren(
      ...(r.k === 'done'
        ? [
            line(t('translate.from', { lang: name(r.from) }), hide()),
            h('div', { class: 'text', lang }, r.text),
          ]
        : r.k === 'working'
          ? [
              line(
                r.loaded === undefined || r.loaded >= 1
                  ? t('translate.working')
                  : t('translate.download', { n: Math.round(r.loaded * 100) }),
                hide(),
              ),
            ]
          : r.k === 'same'
            ? [line(t('translate.same', { lang: name(r.from) }), hide())]
            : r.k === 'pair'
              ? [line(t('translate.pair', { from: name(r.from), to: name(lang) }), hide())]
              : r.k === 'unknown'
                ? [line(t('translate.unknown'), hide())]
                : r.k === 'unsupported'
                  ? [line(t('translate.unsupported'), hide())]
                  : [line(t('translate.failed'), retry, hide())]),
    );
    if (el.isConnected) changed(el);
  };
  const run = async (): Promise<void> => {
    draw({ k: 'working' });
    draw(await translateText(text, lang, (loaded) => draw({ k: 'working', loaded })));
  };
  const before = translatedBefore(text, lang);
  if (before) draw(before);
  else void run();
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
