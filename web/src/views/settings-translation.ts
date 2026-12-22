// Settings, Reading: Translation models (docs/interface-translate.md). Which downloadable translation models this
// device keeps, how much room they take, and Remove with an inline question, as nothing can bring them back but
// another download.
import { h } from '../shared/h.ts';
import { both, getLang, t } from '../shared/i18n.ts';
import { offlineTranslation } from '../shared/offline-translator.ts';
import { languageName } from '../shared/translate.ts';
import type { OfflinePair } from '../shared/translation-pairs.ts';
import type { DownloadPlan, StoredModels } from '../shared/translation-worker-protocol.ts';
import { type Entry, frame, searchText } from './settings-entry.ts';
import { bytesText } from './stats-page.ts';

/** Fired on window when a download may have added models, so an open Settings tab reads them again. */
export const MODELS_CHANGED = 'lava89-translation-models';

export function translationEntry(): {
  entry: Entry;
  available: () => boolean;
  dispose: () => void;
} {
  const [group = '', title = ''] = t('set.translation').split(': ');
  const lang = getLang();
  const name = (tag: string): string => languageName(tag, lang);
  const rows = h('div', { class: 'tmodels' });
  const status = h('div', { class: 'tstore', role: 'status' });
  const node = frame(
    group,
    title,
    null,
    h('div', { class: 'muted' }, t('set.translation.d')),
    rows,
    status,
  );
  node.dataset.entry = 'translation';
  let disposed = false;

  // Only the directions with something here: a list of every language would hide them.
  const pairRow = (pair: OfflinePair, plan: DownloadPlan): HTMLElement => {
    const [from = '', to = ''] = pair.split('>');
    const state = plan.downloadBytes
      ? t('translation.part', { size: bytesText(plan.downloadBytes) })
      : t('translation.ready');
    return h(
      'div',
      { class: 'tmodel' },
      h('span', null, `${name(from)} → ${name(to)}`),
      h('span', { class: 'muted' }, state),
    );
  };
  const say = (words: string, ...controls: HTMLElement[]): void =>
    status.replaceChildren(h('span', null, words), ...controls);

  const show = (stored: StoredModels): void => {
    rows.replaceChildren(
      ...(Object.entries(stored.pairs) as [OfflinePair, DownloadPlan][]).map(([pair, plan]) =>
        pairRow(pair, plan),
      ),
    );
    if (!stored.bytes) return say(t('translation.none'));
    const size = bytesText(stored.bytes);
    const remove = h('button', { class: 'btn', onclick: () => ask(size) }, t('translation.remove'));
    say(t('translation.total', { size }), remove);
  };
  const ask = (size: string): void => {
    const yes = h(
      'button',
      { class: 'btn danger', onclick: () => void drop() },
      t('translation.remove'),
    );
    const no = h('button', { class: 'btn', onclick: () => void read() }, t('translation.keep'));
    say(t('translation.ask', { size }), yes, no);
    no.focus();
  };
  async function read(): Promise<void> {
    const r = await offlineTranslation.stored();
    if (disposed) return;
    if (r.k === 'stored') show(r.stored);
    else say(t('translation.failed'));
  }
  async function drop(): Promise<void> {
    say(t('translation.removing'));
    const r = await offlineTranslation.remove();
    if (disposed) return;
    if (r.k === 'removed') void read();
    else say(t('translation.failed'));
  }
  const again = (): void => void read();
  if (offlineTranslation.enabled()) {
    say(t('translation.checking'));
    addEventListener(MODELS_CHANGED, again);
    void read();
  }

  return {
    entry: {
      group,
      node,
      text: searchText(both('set.translation'), both('set.translation.d'), 'translation'),
      sync: () => false,
    },
    // A browser that cannot run the downloadable translator (no Worker, Web Locks or WebAssembly) keeps nothing, so
    // there is nothing to show or remove.
    available: () => offlineTranslation.enabled(),
    dispose: () => {
      disposed = true;
      removeEventListener(MODELS_CHANGED, again);
    },
  };
}
