// The main page of Stats: what this device has sent and received since counting began, the relays that carried the
// most, and the way to the other sections. The numbers are plain; the long tables are subpages.
import type { EngineStats } from '../engine/protocol.ts';
import { clockOf, dayOf } from '../shared/format.ts';
import { h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import type { ViewEnv } from './registry.ts';
import { relayName } from './stats-details.ts';
import { bytesText, num, type StatsPage } from './stats-page.ts';
import { watchStats } from './stats-poll.ts';

const TOP = 5;
const LINKS = [
  ['overview', 'stats.sub.overview'],
  ['requests', 'stats.sub.requests'],
  ['signer', 'stats.sub.signer'],
] as const satisfies readonly (readonly [StatsPage, Key])[];

export function mountStatsHome(
  el: HTMLElement,
  env: ViewEnv,
  go: (page: StatsPage) => void,
): () => void {
  const figure = (label: Key) => {
    const val = h('div', { class: 'sval' }, '—');
    return { val, node: h('div', { class: 'sfig' }, h('div', { class: 'slabel' }, t(label)), val) };
  };
  const figs = {
    bytesIn: figure('stats.traffic.in'),
    bytesOut: figure('stats.traffic.out'),
    eventsReceived: figure('stats.traffic.eventsIn'),
    eventsSent: figure('stats.traffic.eventsOut'),
  };
  const since = h('div', { class: 'shead' });
  const note = h('div', { class: 'ssub muted snote' }, t('stats.traffic.note'));
  const state = h('div', { class: 'fstate muted' }, t('stats.traffic.waiting'));
  const failed = h('div', { class: 'fstate bad', role: 'status', hidden: true });
  const top = h('div', { class: 'stop' });
  const topHead = h(
    'div',
    { class: 'shead' },
    h('span', null, t('stats.top')),
    h(
      'button',
      { class: 'lnk', 'data-f': 'all-relays', onclick: () => go('relays') },
      t('stats.allRelays'),
    ),
  );
  const resetAsk = h('div', { class: 'sconfirm', role: 'group', hidden: true });
  const resetBtn = h(
    'button',
    { class: 'lnk', 'data-f': 'reset', onclick: () => ask(true) },
    t('stats.reset'),
  );
  const ask = (open: boolean): void => {
    resetAsk.hidden = !open;
    resetBtn.hidden = open;
    failed.hidden = true;
    if (open) resetAsk.querySelector<HTMLElement>('[data-f="reset-no"]')?.focus();
    else resetBtn.focus();
  };
  resetAsk.append(
    h('span', null, t('stats.reset.ask')),
    h(
      'button',
      {
        class: 'btn',
        'data-f': 'reset-yes',
        onclick: async () => {
          const r = await env.engine.act({ a: 'traffic.reset' });
          ask(false);
          failed.hidden = r.ok;
          failed.textContent = r.ok ? '' : t('stats.reset.failed');
        },
      },
      t('stats.reset.yes'),
    ),
    h(
      'button',
      { class: 'btn', 'data-f': 'reset-no', onclick: () => ask(false) },
      t('stats.reset.no'),
    ),
  );
  const links = h(
    'div',
    { class: 'slinks' },
    h('div', { class: 'shead' }, t('stats.more')),
    ...LINKS.map(([page, label]) =>
      h(
        'button',
        { class: 'slink', 'data-page': page, onclick: () => go(page) },
        t(label),
        h('span', { 'aria-hidden': 'true' }, '›'),
      ),
    ),
  );

  const draw = (s: EngineStats | undefined): void => {
    const traffic = s?.traffic;
    state.hidden = traffic !== undefined;
    if (!traffic) {
      state.textContent = s ? t('stats.traffic.none') : t('stats.traffic.waiting');
      since.textContent = '';
      top.replaceChildren();
      return;
    }
    since.replaceChildren(
      h(
        'span',
        null,
        t('stats.traffic', { when: `${dayOf(traffic.startedAt)} ${clockOf(traffic.startedAt)}` }),
      ),
      resetBtn,
    );
    figs.bytesIn.val.textContent = bytesText(traffic.total.bytesIn);
    figs.bytesOut.val.textContent = bytesText(traffic.total.bytesOut);
    figs.eventsReceived.val.textContent = num(traffic.total.eventsReceived);
    figs.eventsSent.val.textContent = num(traffic.total.eventsSent);
    const most = [...traffic.relays]
      .sort(
        (a, b) => b.bytesIn + b.bytesOut - (a.bytesIn + a.bytesOut) || a.url.localeCompare(b.url),
      )
      .filter((r) => r.bytesIn + r.bytesOut > 0)
      .slice(0, TOP);
    top.replaceChildren(
      ...most.map((r) =>
        h(
          'div',
          { class: 'srow stoprow' },
          relayName(r.url),
          h('span', { class: 'muted' }, `↓ ${bytesText(r.bytesIn)}  ↑ ${bytesText(r.bytesOut)}`),
        ),
      ),
    );
  };

  const watch = watchStats(env.engine, draw);
  el.replaceChildren(
    since,
    resetAsk,
    failed,
    h('div', { class: 'sfigs' }, ...Object.values(figs).map((f) => f.node)),
    note,
    state,
    topHead,
    top,
    links,
  );
  const off = env.visible.subscribe((on) => watch.show(on));
  watch.show(env.visible.get());
  return () => {
    off();
    watch.dispose();
  };
}
