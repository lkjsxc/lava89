// Stats: a main page (traffic, the busiest relays, links) and subpages for the sections that were once one long
// page. The page in front is kept with the tab; a subpage has one way back.
import type { RelayRow } from '../engine/protocol.ts';
import { hostOf } from '../shared/address.ts';
import { h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import { loadViewState, saveViewState } from '../shared/view-state.ts';
import { watchList } from './lists.ts';
import type { ViewEnv } from './registry.ts';
import { listed } from './relay-facts.ts';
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

function relayMenu(env: ViewEnv): () => void {
  let urls: string[] = []; // bound: the reader's configured relays
  const stop = watchList(env, 'relays', (rows) => {
    urls = rows
      .filter((row): row is RelayRow => row.kind === 'relay' && listed(row))
      .map((row) => row.url);
  });
  env.menu(() => [
    ...(urls.length
      ? [
          {
            label: t('relays.openEach', { n: urls.length }),
            run: () => {
              for (const relay of urls)
                env.open('relay', { relay, title: hostOf(relay) }, { background: true });
            },
          },
        ]
      : []),
    { label: t('relays.edit'), run: () => env.open('settings', { at: 'set.relayList' }) },
  ]);
  return stop;
}

export function mountStats(el: HTMLElement, env: ViewEnv): () => void {
  const saved = loadViewState<{ page?: string | null }>(env.instance);
  let page: StatsPage | undefined = PAGES.find((p) => p === saved.page);
  let stop = (): void => {};
  const go = (next: StatsPage | undefined): void => {
    stop();
    page = next;
    saveViewState(env.instance, { ...loadViewState(env.instance), page: page ?? null });
    const body = h('div', { class: 'stats-body' });
    env.menu(() => []);
    if (page) {
      const stopPage = mountStatsPage(body, env, page);
      const stopMenu = page === 'relays' ? relayMenu(env) : undefined;
      stop = () => {
        stopPage();
        stopMenu?.();
      };
    } else stop = mountStatsHome(body, env, go);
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
