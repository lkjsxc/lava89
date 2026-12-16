// Settings' last entry: which lava89 this is (owner, 2026-12-05). The brand menu opens Settings here.
import { h } from '../shared/h.ts';
import { both, t } from '../shared/i18n.ts';
import { reloadReport } from '../shared/reload.ts';
import { buildFacts, reportLine } from './about-facts.ts';
import { sendLogs } from './post-timing.ts';
import type { ViewEnv } from './registry.ts';
import { type Entry, frame, searchText } from './settings-entry.ts';

export function aboutEntry(env: ViewEnv): { entry: Entry; dispose(): void } {
  const [group = '', title = ''] = t('set.about').split(': ');
  const facts = buildFacts(env.engine);
  let said: ReturnType<typeof setTimeout> | undefined;
  const say = (key: 'about.copied' | 'copyFailed'): void => {
    copy.textContent = t(key);
    clearTimeout(said);
    said = setTimeout(() => (copy.textContent = t('about.copy')), 2000);
  };
  // The report is the version line plus this session's send records (`post-timing.ts`), which used to be a "Copy send
  // log" button on every post (owner Post 196288, 2026-12-10).
  const copy = h('button', {
    onclick: () => {
      const line = [reportLine(env.engine.info.get()), reloadReport()].join('\n');
      const text = env.engine.stats().then(
        (stats) => report(line, sendLogs(stats)),
        () => report(line, sendLogs()),
      );
      // Keep clipboard permission tied to the press even when the Worker takes its four-second deadline to answer.
      const wrote =
        typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write
          ? navigator.clipboard.write([
              new ClipboardItem({
                'text/plain': text.then((value) => new Blob([value], { type: 'text/plain' })),
              }),
            ])
          : text.then((value) => navigator.clipboard.writeText(value));
      void wrote.then(
        () => say('about.copied'),
        () => say('copyFailed'),
      );
    },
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

const report = (line: string, sends: string): string => (sends ? `${line}\n\n${sends}` : line);
