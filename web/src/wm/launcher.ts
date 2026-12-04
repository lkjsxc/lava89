// New tab page: `+` opens it as a tab, and picking a card turns that tab into the chosen view. Typing filters the
// cards in English and Japanese alike, whatever the interface language; text that names a hashtag, a person or a
// note, or is simply words to search for, is offered as a first card of its own.
import type { Engine } from '../engine/client.ts';
import type { NappletManifest } from '../engine/protocol.ts';
import { nappletsRow, watchSavedNapplets } from '../napplets/napplet-catalog.ts';
import { h, replaceChildren } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { pressed } from '../shared/keys.ts';
import type { NostrLink } from '../shared/nostr-link.ts';
import { primaryPointerIsCoarse } from '../shared/platform.ts';
import { loadViewState, saveViewState } from '../shared/view-state.ts';
import { serves } from '../views/registry.ts';

export const NEW_TAB = 'new';
export type Choice = {
  readonly kind: string;
  readonly title: string;
  readonly section?: 'napplets';
  readonly author?: string;
  readonly hint: string;
  /** Lower-case text the filter matches: both languages' labels, the id and aliases. */
  readonly search: string;
  /** State the opened tab starts with (a typed hashtag, search words, a reference). */
  readonly state?: object;
  readonly link?: NostrLink;
  /** A napplet: kept by the reader (Napplet Home lists these first). */
  readonly saved?: boolean;
  /** A napplet: its signed manifest where one is known (About); lava89's own are read when About is pressed. */
  readonly manifest?: NappletManifest;
};
export type LauncherApi = {
  choices(): readonly Choice[];
  /** Cards made from the typed text itself (search, hashtag, a pasted npub or note). */
  typed(text: string): readonly Choice[];
  pick(choice: Choice): void;
  close(): void;
};
export type Launcher = { update(): void; focus(byKey?: boolean): void; dispose(): void };

/** Every word typed occurs in the choice's search text. Exported for tests. */
export const matchesWords = (search: string, typed: string): boolean =>
  typed
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => search.includes(w));

/** How well a title answers the typed text: named exactly, then starting so, then anything else. A page named
 * "Terms" goes before Documentation, whose description mentions terms. Exported for tab search. */
export const titleRank = (title: string, typed: string): number => {
  const a = title.toLowerCase();
  const b = typed.trim().toLowerCase();
  return b && a === b ? 2 : b && a.startsWith(b) ? 1 : 0;
};

export function mountLauncher(
  el: HTMLElement,
  api: LauncherApi,
  instance = '',
  engine?: Engine,
): Launcher {
  const state = loadViewState<{ search?: string }>(instance);
  const list = h('div');
  const shown = (): Choice[] => {
    const text = filter.value.trim();
    const views = [...(serves(24) ? [nappletsRow()] : []), ...api.choices()].filter((c) =>
      matchesWords(c.search, text),
    );
    const all = text ? [...views, ...api.typed(text)] : views;
    return all.sort((a, b) => titleRank(b.title, text) - titleRank(a.title, text));
  };
  const card = (c: Choice, first: boolean): HTMLElement =>
    h(
      'button',
      { class: first ? 'ncard first' : 'ncard', onclick: () => api.pick(c) },
      h('b', null, c.title),
      c.hint ? h('span', { class: 'muted' }, c.hint) : null,
    );
  const update = (): void => {
    state.search = filter.value;
    if (instance) saveViewState(instance, state);
    const all = shown();
    const grid = (items: Choice[]): HTMLElement =>
      h(
        'div',
        { class: 'ngrid' },
        items.map((c) => card(c, c === all[0] && filter.value !== '')),
      );
    replaceChildren(list, all.length ? grid(all) : h('p', { class: 'muted' }, t('launcher.none')));
  };
  const filter = h('input', {
    type: 'search',
    value: state.search ?? '',
    class: 'wide',
    placeholder: t('launcher.placeholder'),
    'aria-label': t('launcher.placeholder'),
    oninput: update,
    onkeydown: (e) => {
      const ev = e as KeyboardEvent;
      const first = shown()[0]; // Enter that confirms Japanese input is not a choice: `pressed` skips it
      if (pressed(ev, 'launcherPick') && first) api.pick(first);
      if (pressed(ev, 'launcherClose')) api.close();
    },
  });
  el.classList.add('launcher');
  el.tabIndex = -1;
  el.replaceChildren(filter, list);
  update();
  const offNapplets = watchSavedNapplets(update);
  const offReady = engine?.info.subscribe(update);
  return {
    update,
    focus(byKey = false) {
      // A touch open gives focus to the view so a previously focused field releases the keyboard.
      if (byKey || !primaryPointerIsCoarse()) filter.focus();
      else el.focus({ preventScroll: true });
    },
    dispose() {
      offReady?.();
      offNapplets();
    },
  };
}
