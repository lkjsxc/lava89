// The translation under a note (docs/interface-translate.md): one faint line saying what is happening, the words
// when they come, and the few choices each state needs. A downloadable model is fetched only after the reader
// presses Download in this panel; its progress and Cancel stay in the same line.
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import {
  languageName,
  sourceChoices,
  type Translated,
  translatedBefore,
  translateText,
} from '../shared/translate.ts';
import { modelsFromMozilla } from '../shared/translation-pairs.ts';
import { MODELS_CHANGED } from './settings-translation.ts';
import { bytesText } from './stats-page.ts';

type Shown =
  | Translated
  | { k: 'working' }
  | { k: 'browser-model'; share: number }
  | { k: 'getting'; from: string; share: number; bytes: number };

export type PanelHooks = {
  /** The reader's choice of the note's language, kept with the tab; undefined when detected. */
  readonly from: string | undefined;
  choose(from: string): void;
  hide(): void;
};

// What ends a panel's request when the reader closes it from the note's menu. A panel dropped by a redraw keeps its
// request: the note drawn again waits for that answer instead of starting a second download.
const ends = new WeakMap<HTMLElement, () => void>();
/** Ends the request of a panel the reader closed. */
export const endPanel = (el: HTMLElement): void => ends.get(el)?.();

const stop = (f: () => void) => (e: Event) => (e.stopPropagation(), f());
const lnk = (words: string, f: () => void): HTMLElement =>
  h('button', { class: 'lnk', onclick: stop(f) }, words);

/** A panel that translates `text` into `lang` as soon as it is made and redraws itself as the answer comes. */
export function createTranslatePanel(text: string, lang: string, hooks: PanelHooks): HTMLElement {
  const el = h('div', { class: 'trans', 'aria-live': 'polite' });
  const name = (tag: string): string => languageName(tag, lang);
  let from = hooks.from;
  let found = ''; // the language the last answer named, for the download line
  let asked = { cachedBytes: 0, downloadBytes: 0 }; // what the reader agreed to download
  let running: AbortController | undefined;
  let drawn = '';
  let words: HTMLElement | undefined;

  const end = (): void => {
    running?.abort();
    running = undefined;
  };
  ends.set(el, end);
  const hide = (): HTMLElement => lnk(t('translate.hide'), () => (end(), hooks.hide()));
  const line = (said: string, ...controls: HTMLElement[]): HTMLElement => {
    words = h('span', null, said);
    return h('div', { class: 'tline' }, words, ...controls);
  };
  // The reader names the note's language: one choice is a link, more are a list.
  const choice = (tried?: string): HTMLElement[] => {
    const choices = sourceChoices(lang, tried);
    const pick = (tag: string): void => {
      from = tag;
      hooks.choose(tag);
      void run();
    };
    if (choices.length === 1) {
      const only = choices[0] ?? '';
      return [lnk(t('translate.fromOne', { lang: name(only) }), () => pick(only))];
    }
    if (!choices.length) return [];
    const list = h(
      'select',
      {
        class: 'tfrom',
        'aria-label': t('translate.choose'),
        onclick: (e: Event) => e.stopPropagation(),
        onchange: () => list.value && pick(list.value),
      },
      h('option', { value: '', disabled: true, selected: true }, t('translate.choose')),
      choices.map((tag) => h('option', { value: tag }, name(tag))),
    );
    return [list];
  };
  const said = (r: Shown): string => {
    if (r.k === 'browser-model') return t('translate.download', { n: Math.floor(r.share * 100) });
    if (r.k === 'getting')
      return t('translate.getting', {
        from: name(r.from),
        to: name(lang),
        n: Math.floor(r.share * 100),
        size: bytesText(r.bytes),
      });
    return '';
  };

  const draw = (r: Shown): void => {
    el.setAttribute('aria-busy', String(['working', 'browser-model', 'getting'].includes(r.k)));
    // Progress only changes its words, so a pointer or the keyboard on Cancel is not disturbed.
    if (r.k === drawn && words && (r.k === 'getting' || r.k === 'browser-model')) {
      words.textContent = said(r);
      return;
    }
    drawn = r.k;
    el.replaceChildren(...parts(r));
    if (el.isConnected) el.dispatchEvent(new Event('note-content-changed', { bubbles: true }));
  };
  const parts = (r: Shown): HTMLElement[] => {
    switch (r.k) {
      case 'done':
        return [
          line(
            t(r.viaEnglish ? 'translate.fromVia' : 'translate.from', { lang: name(r.from) }),
            hide(),
          ),
          h('div', { class: 'text', lang }, r.text),
        ];
      case 'working':
        return [line(t('translate.working'), hide())];
      case 'browser-model':
        return [line(said(r), hide())];
      case 'getting':
        return [
          line(
            said(r),
            lnk(t('translate.cancel'), () => void run()),
          ),
        ];
      case 'consent': {
        const size = bytesText(r.plan.downloadBytes);
        const where = modelsFromMozilla ? 'translate.consent' : 'translate.consentHere';
        const get = h(
          'button',
          { class: 'btn', onclick: stop(() => void run(true)) },
          t('translate.get', { size }),
        );
        return [
          line(t(where, { from: name(r.from), to: name(lang), size }), ...choice(r.from)),
          h('div', { class: 'tacts' }, get, hide()),
        ];
      }
      case 'same':
        return [line(t('translate.same', { lang: name(r.from) }), ...choice(), hide())];
      case 'pair':
        return [
          line(
            t('translate.pair', { from: name(r.from), to: name(lang) }),
            ...choice(r.from),
            hide(),
          ),
        ];
      case 'unknown':
        return [line(t('translate.unknown'), ...choice(), hide())];
      case 'unsupported':
        return [line(t('translate.unsupported'), hide())];
      case 'too-long':
        return [line(t('translate.tooLong'), hide())];
      default: {
        const again = r.k === 'failed' && r.download === true;
        return [
          line(
            t(again ? 'translate.getFailed' : 'translate.failed'),
            lnk(t('translate.retry'), () => void run(again)),
            hide(),
          ),
        ];
      }
    }
  };

  /** Translates, replacing any request still running. `allowDownload` is the reader's Download or Try again. */
  async function run(allowDownload = false): Promise<void> {
    running?.abort();
    const mine = new AbortController();
    running = mine;
    draw({ k: 'working' });
    const r = await translateText(text, lang, {
      from,
      allowDownload,
      signal: mine.signal,
      progress: (share, bytes) => {
        if (running !== mine) return;
        // Cached files are counted too; only an agreed download is shown as one.
        if (share >= 1) draw({ k: 'working' });
        else if (bytes === undefined) draw({ k: 'browser-model', share });
        else if (allowDownload) {
          // Files already here are counted first; the line speaks only of the download agreed to.
          const got = Math.max(0, share * bytes - asked.cachedBytes);
          const size = asked.downloadBytes || bytes;
          draw({ k: 'getting', from: from ?? found, share: Math.min(1, got / size), bytes: size });
        }
      },
    });
    if (allowDownload) dispatchEvent(new Event(MODELS_CHANGED));
    if (running !== mine) return;
    running = undefined;
    // Cancelled from elsewhere than this panel: ask again, with what is left to download.
    if (r.k === 'cancelled') return void run();
    if ('from' in r) found = r.from;
    if (r.k === 'consent') asked = r.plan;
    draw(r);
  }

  const before = translatedBefore(text, lang, from);
  if (before) draw(before);
  else void run();
  return el;
}
