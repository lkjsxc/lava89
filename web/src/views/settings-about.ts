// Settings' last entry: which lava89 this is (owner, 2026-12-05). The brand menu opens Settings here.
import { h } from '../shared/h.ts';
import { both, t } from '../shared/i18n.ts';
import { buildFacts, reportLine } from './about-facts.ts';
import type { ViewEnv } from './registry.ts';
import { type Entry, frame, searchText } from './settings-entry.ts';

export function aboutEntry(env: ViewEnv): { entry: Entry; dispose(): void } {
  const [group = '', title = ''] = t('set.about').split(': ');
  const facts = buildFacts(env.engine);
  let said: ReturnType<typeof setTimeout> | undefined;
  const copy = h('button', {
    onclick: () =>
      void navigator.clipboard.writeText(reportLine(env.engine.info.get())).then(
        () => {
          copy.textContent = t('about.copied');
          clearTimeout(said);
          said = setTimeout(() => (copy.textContent = t('about.copy')), 2000);
        },
        () => undefined,
      ),
  });
  copy.textContent = t('about.copy');
  const node = frame(
    group,
    title,
    null,
    h('div', { class: 'muted' }, t('set.about.d')),
    h('dl', { class: 'facts about-facts' }, facts.rows),
    h(
      'div',
      { class: 'actions' },
      copy,
      h('button', { onclick: () => env.open('docs', { page: 'about' }) }, t('docs.about')),
    ),
  );
  node.dataset.entry = 'about';
  return {
    entry: {
      group,
      text: searchText(both('set.about'), both('set.about.d'), 'about version commit build'),
      node,
      sync: () => false,
    },
    dispose() {
      clearTimeout(said);
      facts.dispose();
    },
  };
}
