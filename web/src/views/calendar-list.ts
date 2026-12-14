// The Calendars tab: NIP-52 events the reader's relays hold, Upcoming (soonest first, happening now included) or
// Past (most recent first), from everyone or from the people the reader follows. The engine sends checked rows in
// start order; which side of now a row falls on is decided here, at each draw, by the reader's clock. A row never
// moves while it is read: the split is taken again only when rows change or the tab comes back to the front.
import type { CalendarRow } from '../engine/calendar-types.ts';
import type { Row, SubState } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import type { Disposer } from '../shared/signal.ts';
import { loadViewState, saveViewState } from '../shared/view-state.ts';
import { renderCalendarRow } from './calendar-row.ts';
import { phase, splitByTime, todayStart } from './calendar-time.ts';
import { hubHeader, hubTab } from './hub.ts';
import { type Keyed, reconcile, watchList } from './lists.ts';
import type { ViewEnv } from './registry.ts';

type When = 'upcoming' | 'past';
type Whose = 'global' | 'following';
type State = { when?: When; whose?: Whose };

function chip(label: Key, on: boolean, choose: () => void): HTMLButtonElement {
  return h(
    'button',
    { class: `chip${on ? ' on' : ''}`, type: 'button', 'aria-pressed': on, onclick: choose },
    t(label),
  );
}

export function mountCalendars(el: HTMLElement, env: ViewEnv): Disposer {
  const state = loadViewState<State>(env.instance);
  const save = (): void => saveViewState(env.instance, state);
  const signedIn = (): boolean => Boolean(env.engine.me());
  const when = (): When => (state.when === 'past' ? 'past' : 'upcoming');
  // A visitor follows nobody: only Everyone applies.
  const whose = (): Whose => (signedIn() && state.whose === 'following' ? 'following' : 'global');

  const tabs = (['upcoming', 'past'] as const).map((id) =>
    hubTab(id, id === 'upcoming' ? 'cal.upcoming' : 'cal.past', () => {
      if (when() === id) return;
      state.when = id;
      save();
      paint();
      draw();
    }),
  );
  const scope = h('div', {
    class: 'seg-ctl cal-whose',
    role: 'group',
    'aria-label': t('cal.whose'),
  });
  const relays = h('span', { class: 'cal-relays' });
  const list = h('div', { class: 'list cal-list', role: 'list', 'aria-label': t('view.calendar') });
  const status = h('div', { class: 'fstate muted' });
  el.replaceChildren(
    h(
      'div',
      { class: 'cal' },
      h(
        'div',
        { class: 'cal-top' },
        hubHeader('cal.scope', tabs, scope),
        h('p', { class: 'cal-basis faint' }, t('cal.basis'), ' ', relays),
      ),
      list,
      status,
    ),
  );

  let rows: readonly CalendarRow[] = [];
  let loaded = false;
  let sub: SubState | undefined;
  const cache: Keyed = new Map(); // bound: the rows of one draw
  const paint = (): void => {
    for (const tab of tabs) {
      const on = tab.dataset.section === when();
      tab.classList.toggle('on', on);
      tab.setAttribute('aria-selected', String(on));
    }
    scope.hidden = !signedIn();
    scope.replaceChildren(
      chip('cal.everyone', whose() === 'global', () => choose('global')),
      chip('cal.following', whose() === 'following', () => choose('following')),
    );
  };
  const draw = (): void => {
    const now = Date.now();
    const shown = splitByTime(rows, now)[when()];
    // The phase and the day are part of what a node shows, so a row redraws when either changes, and only then.
    const items = shown.map((row) => ({
      key: row.key,
      row,
      at: phase(row.schedule, now),
      day: todayStart(now),
    }));
    reconcile(list, cache, items, (item) => renderCalendarRow(item.row, env, now));
    const asked = sub?.relaysAsked ?? 0;
    const answered = sub?.relaysAnswered ?? 0;
    relays.textContent =
      asked && answered < asked ? `· ${t('cal.relays', { asked, answered })}` : '';
    status.textContent = shown.length
      ? ''
      : sub?.phase === 'failed'
        ? t('cal.failed')
        : !loaded || sub?.phase === 'cache'
          ? t('cal.loading')
          : whose() === 'following'
            ? t('cal.none.following')
            : t(when() === 'upcoming' ? 'cal.none.upcoming' : 'cal.none.past');
  };

  let stop: Disposer | undefined;
  const watch = (): void => {
    stop?.();
    rows = [];
    loaded = false;
    sub = undefined;
    stop = watchList(
      env,
      'calendar',
      (next: readonly Row[], done, s) => {
        rows = next.filter((r): r is CalendarRow => r.kind === 'calendarEvent');
        loaded = done || loaded;
        if (s) sub = s;
        draw();
      },
      () => ({
        since: todayStart(Date.now()),
        ...(whose() === 'following' ? { show: 'following' } : {}),
      }),
    );
  };
  function choose(next: Whose): void {
    if (whose() === next) return;
    state.whose = next;
    save();
    paint();
    watch();
  }
  paint();
  watch();
  const offs = [
    env.engine.accounts.subscribe(paint),
    env.visible.subscribe((on) => void (on && draw())),
  ];
  return () => {
    for (const off of offs) off();
    stop?.();
  };
}
