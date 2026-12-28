// The first row of a feed's content: it scrolls away with the rows and never floats over them. Notifications: a
// row of quiet toggles, one per kind of news. Other feeds: the filter row. Whether the row is there is the tab's choice
// or a setting (bar-choice.ts); hidden, it still comes for "/" and stays for as long as it narrows the feed. Search
// has its own row (search-bar.ts), always there.

import type { NotificationType, SubState } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { pressed, typing } from '../shared/keys.ts';
import { createBarChoice } from './bar-choice.ts';
import { rich } from './can.ts';
import { type Filter, filterBar, filterNarrows, filterQuery } from './filter-bar.ts';
import { TYPES } from './notification-types.ts';
import type { ViewEnv } from './registry.ts';
import { mountSearchBar } from './search-bar.ts';

export type BarState = {
  text?: string;
  filter?: Filter;
  /** Notifications: the kinds picked (none picked: everything). */
  only?: string[];
  /** This tab's own choice to show or hide the row; absent: the setting's. */
  row?: boolean;
};

/** The notification types a pick stands for (nothing picked: no narrowing). Pure, tested. */
export const typesQuery = (only: readonly string[] = []): NotificationType[] | undefined => {
  const types = TYPES.filter(([id]) => only.includes(id)).flatMap(([, , , list]) => list);
  return types.length ? types : undefined;
};

const BARRED = new Set(['their-home', 'home', 'global', 'hashtag', 'bookmarks', 'relay']);

export function mountFeedBar(o: {
  kind: string;
  el: HTMLElement;
  slot: HTMLElement;
  state: BarState;
  env: ViewEnv;
  save(): void;
  reopen(): void;
}): (() => void) & { status?(s: SubState): void } {
  const { kind, el, slot, state, env } = o;
  if (kind === 'search') return mountSearchBar(o);
  let current: (HTMLElement & { dispose?: () => void }) | null = null;
  const openPicker = () => slot.querySelector<HTMLDialogElement>('.period-picker[open]');
  /** Replaces the bar; what is being read stays where it is, and the keyboard stays on the control it was on. */
  const put = (bar: HTMLElement | null): void => {
    const controls = (): HTMLElement[] => [
      ...slot.querySelectorAll<HTMLElement>(':is(button, input):not(.period-picker *)'),
    ];
    const held = controls().indexOf(document.activeElement as HTMLElement);
    const was = slot.offsetHeight;
    current?.dispose?.();
    current = bar;
    slot.replaceChildren(...(bar ? [bar] : []));
    const now = slot.offsetHeight;
    if (now !== was && el.scrollTop > 0) el.scrollTop += now - was;
    if (held >= 0) controls()[held]?.focus({ preventScroll: true });
  };

  let deferred = false;
  let redrawTimer: ReturnType<typeof setTimeout> | undefined;
  const drafts = new Map<string, string>(); // bound: fields of one filter bar
  const keepDrafts = (): void => {
    for (const field of slot.querySelectorAll<HTMLInputElement>('input:not(.period-picker *)'))
      drafts.set(field.getAttribute('aria-label') ?? '', field.value);
  };
  const release = (): void => {
    clearTimeout(redrawTimer);
    if (deferred) redrawTimer = setTimeout(() => draw(), 0);
  };
  slot.addEventListener('focusout', release);
  slot.addEventListener('click', release);
  slot.addEventListener('close', release, true);

  if (kind === 'notifications') {
    const draw = (): void => {
      const only = state.only ?? [];
      if (!choice.wanted() && !only.length) return put(null);
      const toggle = (id: string) => (): void => {
        state.only = only.includes(id) ? only.filter((x) => x !== id) : [...only, id];
        o.save();
        draw();
        o.reopen();
      };
      put(
        h(
          'div',
          { class: 'fbar ntypes', role: 'toolbar', 'aria-label': t('filter.title') },
          TYPES.map(([id, name, label]) =>
            h(
              'button',
              {
                class: only.includes(id) ? 'ntype on' : 'ntype',
                title: t(label),
                'aria-label': t(label),
                'aria-pressed': only.includes(id),
                onclick: toggle(id),
              },
              icon(name),
            ),
          ),
        ),
      );
    };
    const choice = createBarChoice({
      env,
      slot,
      state,
      save: o.save,
      draw,
      narrows: () => Boolean(state.only?.length),
      clear() {
        state.only = [];
        o.save();
        draw();
        o.reopen();
      },
    });
    draw();
    return choice.dispose;
  }
  if (!BARRED.has(kind)) return () => undefined;

  const filter = (): Filter => ({ ...state.filter });
  let applied = JSON.stringify(filterQuery(filter(), rich(env.engine)));
  const input = (): HTMLInputElement | null => slot.querySelector('input');
  const draw = (): void => {
    if (
      openPicker() ||
      slot.querySelector('button:active') ||
      (slot.contains(document.activeElement) &&
        document.activeElement?.matches('input, textarea, select'))
    ) {
      deferred = true;
      return;
    }
    deferred = false;
    keepDrafts();
    const f = filter();
    if (!choice.wanted() && !f.shown && !filterNarrows(f)) return put(null);
    put(
      filterBar(
        f,
        'filter.query',
        (next, typed, apply = true) => {
          state.filter = next;
          o.save();
          const full = rich(env.engine);
          if (!apply) return;
          const query = JSON.stringify(filterQuery(next, full));
          const narrowed = query !== applied;
          applied = query;
          if (!typed) draw();
          if (narrowed) o.reopen();
        },
        () => show(false),
        clear,
        {
          rich: rich(env.engine),
          news:
            (kind === 'home' || kind === 'global' || kind === 'their-home') && !!env.engine.me(),
        },
      ),
    );
    for (const field of slot.querySelectorAll<HTMLInputElement>('input:not(.period-picker *)')) {
      const raw = drafts.get(field.getAttribute('aria-label') ?? '');
      if (raw !== undefined) field.value = raw;
    }
  };
  /** Puts the keyboard in the row's field, bringing the row and the top of the list in, or leaves the field (a
   * row that the setting hides goes away again unless it narrows the feed). */
  const show = (on: boolean): void => {
    state.filter = { ...state.filter, shown: on, open: on ? state.filter?.open : false };
    o.save();
    draw();
    if (on) input()?.focus();
    else el.focus({ preventScroll: true });
  };
  const clear = (): void => {
    state.filter = state.filter?.news ? { news: true } : {};
    applied = JSON.stringify(filterQuery(filter(), rich(env.engine)));
    drafts.clear();
    slot.replaceChildren();
    o.save();
    draw();
    o.reopen();
    el.focus({ preventScroll: true });
  };
  const key = (e: KeyboardEvent): void => {
    if (!pressed(e, 'filter') || typing(e)) return;
    if (!env.visible.get() || !el.closest('.pane.cur')) return;
    e.preventDefault();
    show(true);
  };
  window.addEventListener('keydown', key);
  el.tabIndex = -1;
  const choice = createBarChoice({
    env,
    slot,
    state,
    save: o.save,
    draw,
    narrows: () => filterNarrows(filter()),
    clear,
    forget: () => void (state.filter = { ...state.filter, shown: false, open: false }),
  });
  draw();
  // The engine says what it understands after the first rows were asked for: a filter is then asked again in full.
  // Compare the whole query, not only narrowing: notifications flowing into Home narrow nothing, yet a Home asked
  // for before the engine spoke lacked them until the reader touched the filter (owner, 2026-11-30).
  let full = rich(env.engine);
  const offInfo = env.engine.info.subscribe(() => {
    if (full === rich(env.engine)) return;
    full = !full;
    draw();
    const query = JSON.stringify(filterQuery(filter(), full));
    if (query === applied) return;
    applied = query;
    o.reopen();
  });
  const offWho = env.engine.accounts.subscribe(draw);
  const offVisible = env.visible.subscribe((visible) => {
    if (!visible) openPicker()?.close();
  });
  return () => (
    openPicker()?.close(),
    clearTimeout(redrawTimer),
    current?.dispose?.(),
    choice.dispose(),
    offInfo(),
    offWho(),
    offVisible(),
    slot.removeEventListener('focusout', release),
    slot.removeEventListener('click', release),
    slot.removeEventListener('close', release, true),
    window.removeEventListener('keydown', key)
  );
}
