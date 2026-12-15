// New tab page: `+` opens it as a tab, and picking a card turns that tab into the chosen view. Typing filters the
// cards in English and Japanese alike, whatever the interface language; text that names a hashtag, a person or a
// note, or is simply words to search for, is offered as a first card of its own.
import type { Engine } from '../engine/client.ts';
import type { Author, NappletManifest } from '../engine/protocol.ts';
import { nappletsRow, watchSavedNapplets } from '../napplets/napplet-catalog.ts';
import { h, replaceChildren } from '../shared/h.ts';
import { both, t } from '../shared/i18n.ts';
import { pressed } from '../shared/keys.ts';
import type { NostrLink } from '../shared/nostr-link.ts';
import { primaryPointerIsCoarse } from '../shared/platform.ts';
import { loadViewState, saveViewState } from '../shared/view-state.ts';
import { avatar } from '../views/avatars.ts';
import { serves } from '../views/registry.ts';

export const NEW_TAB = 'new';
export type Choice = {
  readonly kind: string;
  readonly title: string;
  readonly face?: Author;
  readonly ownProfile?: boolean;
  /** `tools`: listed last on the New tab page, under its own label. `napplets`: a napplet card. */
  readonly section?: 'napplets' | 'tools';
  readonly author?: string;
  readonly hint: string;
  /** Lower-case text the filter matches: both languages' labels, the id and aliases. */
  readonly search: string;
  /** State the opened tab starts with (a typed hashtag, search words, a reference). */
  readonly state?: object;
  readonly link?: NostrLink;
  /** A napplet: kept by the reader (Napplet Home lists these first). */
  readonly saved?: boolean;
  /** Projected manifest metadata for a discovered or saved napplet. */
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

export function ownChoices(engine?: Engine): Choice[] {
  const accounts = engine?.accounts.get();
  const author = accounts?.accounts.find((a) => a.author.pubkey === accounts.active)?.author;
  if (!author) return [];
  return [
    {
      kind: 'profile',
      title: t('view.my-profile'),
      hint: t('view.my-profile.hint'),
      search: `${both('view.my-profile')} ${both('view.my-profile.hint')}`,
      face: author,
      ownProfile: true,
      state: { pubkey: author.pubkey },
    },
    {
      kind: 'my-activity',
      title: t('view.my-activity'),
      hint: t('view.my-activity.hint'),
      search: `${both('view.my-activity')} ${both('view.my-activity.hint')}`,
    },
  ];
}

/** The everyday views lead, so Home is first and Enter on an empty filter opens it. The reader's own profile and
 *  activity join Bookmarks, and Napplets joins the other collections after Articles; either goes last when its
 *  neighbour is not offered. */
export function launcherOrder(
  views: readonly Choice[],
  own: readonly Choice[],
  napplets: readonly Choice[],
): Choice[] {
  const out = [...views];
  const after = (kind: string, add: readonly Choice[]) => {
    const at = out.findIndex((c) => c.kind === kind);
    out.splice(at < 0 ? out.length : at + 1, 0, ...add);
  };
  after('bookmarks', own);
  after('articles', napplets);
  return out;
}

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
    const views = launcherOrder(
      api.choices(),
      ownChoices(engine),
      serves(24) ? [nappletsRow()] : [],
    ).filter((c) => matchesWords(c.search, text));
    const all = text ? [...views, ...api.typed(text)] : views;
    return all.sort((a, b) => titleRank(b.title, text) - titleRank(a.title, text));
  };
  const card = (c: Choice, first: boolean): HTMLElement =>
    h(
      'button',
      { class: first ? 'ncard first' : 'ncard', onclick: () => api.pick(c) },
      h(
        'b',
        { class: c.face ? 'my-profile-card-title' : '' },
        c.face ? avatar(c.face, 'av my-profile-card-avatar') : null,
        c.title,
      ),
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
    // Typed text ranks the cards by how well they answer it, so the Tools label shows only on the unfiltered page:
    // a label there would split the ranked order and could put the card Enter opens below it.
    const tools = filter.value.trim() ? [] : all.filter((c) => c.section === 'tools');
    const rest = all.filter((c) => !tools.includes(c));
    replaceChildren(
      list,
      ...(all.length
        ? [
            rest.length ? grid(rest) : null,
            tools.length ? h('h2', { class: 'ngroup' }, t('launcher.tools')) : null,
            tools.length ? grid(tools) : null,
          ]
        : [h('p', { class: 'muted' }, t('launcher.none'))]),
    );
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
  const offAccounts = engine?.accounts.subscribe(update);
  return {
    update,
    focus(byKey = false) {
      // A touch open gives focus to the view so a previously focused field releases the keyboard.
      if (byKey || !primaryPointerIsCoarse()) filter.focus();
      else el.focus({ preventScroll: true });
    },
    dispose() {
      offReady?.();
      offAccounts?.();
      offNapplets();
    },
  };
}
