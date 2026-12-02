// Stats: a main page (traffic, the busiest relays, links) and subpages for the sections that were once one long
// page. The page in front is kept with the tab; a subpage has one way back.
import { h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import { loadViewState, saveViewState } from '../shared/view-state.ts';
import type { ViewEnv } from './registry.ts';
import { mountStatsHome } from './stats-home.ts';
import { mountStatsPage, type StatsPage } from './stats-page.ts';

export { bytesText, type Mark, relayMark, sortRelays } from './stats-page.ts';

const TITLES: Record<StatsPage, Key> = {
  overview: 'stats.sub.overview',
  relays: 'stats.allRelays',
  requests: 'stats.sub.requests',
  signer: 'stats.sub.signer',
};
const PAGES: readonly StatsPage[] = ['overview', 'relays', 'requests', 'signer'];

export function mountStats(el: HTMLElement, env: ViewEnv): () => void {
  const saved = loadViewState<{ page?: string }>(env.instance);
  let page: StatsPage | undefined = PAGES.find((p) => p === saved.page);
  let stop = (): void => {};
  const go = (next: StatsPage | undefined): void => {
    stop();
    page = next;
    saveViewState(env.instance, { ...loadViewState(env.instance), page });
    const body = h('div', { class: 'stats-body' });
    if (!page) {
      stop = mountStatsHome(body, env, go);
      env.menu(() => [{ label: t('view.relays'), run: () => env.open('relays') }]);
    } else {
      stop = mountStatsPage(body, env, page);
    }
    const back = page
      ? h(
          'div',
          { class: 'sback' },
          h(
            'button',
            { class: 'lnk', 'data-f': 'stats-back', onclick: () => go(undefined) },
            `‹ ${t('stats.back')}`,
          ),
          h('b', null, t(TITLES[page])),
        )
      : null;
    el.replaceChildren(...(back ? [back] : []), body);
    if (page && opened) back?.querySelector('button')?.focus({ preventScroll: true });
  };
  el.classList.add('pad', 'statsv');
  el.tabIndex = -1;
  let opened = false; // the first page of a tab restores; only a press moves the focus
  go(page);
  opened = true;
  return () => stop();
}
