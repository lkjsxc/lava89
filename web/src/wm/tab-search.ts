// The composer key goes to the composer that is open (the one in the current tile first) unless the reader asked for
// a new one each time.
// The command field (owner Posts 437314 and 437356): one button and one key for going to a tab, opening one and doing
// something. It lists the open tabs, everything a new tab could be (the New tab page's choices) and, once something is
// typed, the commands that match; `>` lists commands alone. The arrows walk the list, Enter takes the chosen one.

import type { Engine, Subscription } from '../engine/client.ts';
import type { Author } from '../engine/protocol.ts';
import { nappletChoices, watchSavedNapplets } from '../napplets/napplet-catalog.ts';
import { h, replaceChildren } from '../shared/h.ts';
import { both, t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { keyCaps } from '../shared/keys.ts';
import type { NostrLink } from '../shared/nostr-link.ts';
import { plainName } from '../views/parts.ts';
import { kindOf, serves, viewOf } from '../views/registry.ts';
import { homeTitle } from '../views/their-home.ts';
import { CHOICES } from './choices.ts';
import { type Command, commandText } from './commands.ts';
import { type Choice, matchesWords, titleRank } from './launcher.ts';
import { openPopover } from './menus.ts';

export type TabFinder = {
  readonly engine?: Engine;
  /** The tile the field opens over. */
  anchor(): HTMLElement;
  /** Every open tab of the workspace with its title, in tile order; `here`: in the current tile. */
  tabs(): readonly { tab: string; title: string; here?: boolean; workspace?: number }[];
  show(tab: string, workspace?: number): void;
  /** A new tab in the current tile, in front. */
  open(kind: string, state?: object, link?: NostrLink): void;
  /** What can be done now, besides opening a tab. */
  commands?(): readonly Command[];
  /** Opens the New tab page. */
  newTab?(): void;
  /** The element of the tab in front of the current tile. */
  front(): HTMLElement | undefined;
};

/** The composer with the keyboard in it: the open one (in this tile, else anywhere), or with `fresh` a new one. */
export function goCompose(api: TabFinder, fresh: boolean): void {
  const all = api.tabs().filter((x) => !x.workspace && kindOf(x.tab) === 'compose');
  const there = fresh ? undefined : (all.find((x) => x.here) ?? all[0]);
  if (there) api.show(there.tab);
  else api.open('compose');
  api.front()?.querySelector<HTMLElement>('textarea')?.focus({ preventScroll: true });
}
type Hit = {
  title: string;
  hint: string;
  go(): void;
  open: boolean;
  workspace?: number;
  key?: string;
};

/** What the typed text finds: open tabs first, then the kinds a tab can be and the commands. Exported for tests. */
export function tabHits(
  api: Pick<TabFinder, 'tabs' | 'show' | 'open' | 'commands' | 'newTab'>,
  typed: string,
): Hit[] {
  const only = commandText(typed);
  const text = only ?? typed.trim();
  const rank = (a: { title: string }, b: { title: string }): number =>
    titleRank(b.title, text) - titleRank(a.title, text);
  const commands = (api.commands?.() ?? [])
    .filter((c) => matchesWords(c.search, text))
    .map((c): Hit => ({ title: c.title, hint: c.hint, key: c.key, open: false, go: c.run }));
  if (only !== undefined) return commands.sort(rank);
  const kind = (c: Choice): Hit => ({
    title: c.title,
    hint: c.hint,
    open: false,
    go: () => (c.link ? api.open(c.kind, c.state, c.link) : api.open(c.kind, c.state)),
  });
  const tabs = api
    .tabs()
    .filter(({ tab, title }) => {
      // An open tab is found by what it says on it, and by its kind in either language.
      const v = viewOf(tab);
      const words = `${title} ${v ? both(v.title) : ''} ${tab}`.toLowerCase();
      return matchesWords(words, text);
    })
    .map(
      ({ tab, title, workspace }): Hit => ({
        title,
        hint: '',
        open: true,
        workspace,
        go: () => api.show(tab, workspace),
      }),
    );
  // A name wins over a word in another description ("Relays" used to choose Global, "terms" Documentation).
  const here = new Set(
    api
      .tabs()
      .filter((tab) => tab.here && !tab.workspace)
      .map((tab) => kindOf(tab.tab)),
  );
  const kinds: Hit[] = [
    ...(serves(24) ? nappletChoices().filter((c) => matchesWords(c.search, text)) : []).map(kind),
    ...CHOICES.choices()
      .filter((c) => text || !here.has(c.kind))
      .filter((c) => matchesWords(c.search, text))
      .map(kind),
    ...(text ? [...commands, ...CHOICES.typed(text).map(kind)] : []),
  ].sort(rank);
  const { newTab } = api;
  // The page with everything on it, as cards, ends the list nothing was typed for.
  const all: Hit[] =
    text || !newTab
      ? []
      : [
          {
            title: t('commands.all'),
            hint: '',
            key: keyCaps('tabNew')[0],
            open: false,
            go: newTab,
          },
        ];
  return [...tabs, ...kinds, ...all];
}

/** The bar's own button, where the key opens the search too: one place for one thing (owner Post 418843). */
export const searchButton = (bar: HTMLElement): HTMLElement | undefined =>
  bar.querySelector<HTMLElement>('[data-tab-search]') ?? undefined;

let closeSearch: (() => void) | undefined;
/** A new tab dragged out of the button leaves no list behind it. */
export const closeTabSearch = (): void => closeSearch?.();
export function openTabSearch(layer: HTMLElement, api: TabFinder, button?: HTMLElement): void {
  if (closeSearch) return closeSearch();
  const list = h('div', { class: 'tlist', role: 'listbox' });
  let hits: Hit[] = [];
  let at = 0;
  let people: Subscription | undefined;
  let matches: readonly Author[] = [];
  const pick = (hit: Hit | undefined): void => {
    if (!hit) return;
    close();
    hit.go();
  };
  // `follow`: the reader moved the choice (typing, an arrow), so the list follows it. Results that arrive while the
  // list is open (people as relays answer, a napplet saved elsewhere) redraw it where the reader scrolled it.
  const draw = (follow = false): void => {
    const ordinary = tabHits(api, field.value);
    only.setAttribute('aria-pressed', String(commandText(field.value) !== undefined));
    const homes: Hit[] = matches.map((author) => ({
      title: homeTitle(plainName(author)),
      hint: author.nip05 ?? t('view.their-home'),
      open: false,
      go: () =>
        api.open('their-home', { pubkey: author.pubkey, title: homeTitle(plainName(author)) }),
    }));
    hits = [
      ...ordinary,
      ...homes.filter((hit) => !ordinary.some((old) => old.title === hit.title)),
    ];
    at = Math.min(at, Math.max(0, hits.length - 1));
    replaceChildren(
      list,
      hits.length
        ? hits.map((hit, i) =>
            h(
              'button',
              {
                class: `titem${i === at ? ' on' : ''}${hit.open ? ' open' : ''}${
                  !hit.open && hits[i - 1]?.open ? ' first' : ''
                }`,
                role: 'option',
                'aria-selected': i === at,
                tabindex: -1,
                onclick: () => pick(hit),
              },
              h('span', { class: 'clip', title: hit.title }, hit.title),
              hit.workspace ? h('span', { class: 'tworkspace' }, String(hit.workspace)) : null,
              hit.hint ? h('span', { class: 'muted clip', title: hit.hint }, hit.hint) : null,
              hit.key ? h('kbd', null, hit.key) : null,
            ),
          )
        : h('div', { class: 'empty' }, t('launcher.none')),
    );
    if (follow) list.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  };
  const typed = (): void => {
    at = 0;
    matches = [];
    draw(true);
    people?.close();
    people = undefined;
    const text = field.value.trim();
    if (!text || commandText(text) !== undefined || (api.engine?.info.get()?.version ?? 0) < 5)
      return;
    people = api.engine?.open(
      { source: 'people', text, account: api.engine.me() || undefined },
      {
        rows: (rows) => {
          matches = rows.filter((row) => row.kind === 'person').map((row) => row.author);
          draw();
        },
        patch: () => people?.window('top', 0, 6),
      },
    );
    people?.window('top', 0, 6);
    people?.visible(true);
  };
  const field = h('input', {
    type: 'search',
    placeholder: t('commands.placeholder'),
    'aria-label': t('commands.placeholder'),
    autocapitalize: 'off',
    spellcheck: 'false',
    oninput: () => typed(),
    onkeydown: (e) => {
      const ev = e as KeyboardEvent;
      if (ev.isComposing || ev.keyCode === 229) return; // Enter that confirms Japanese input is not a choice
      const dir = ev.key === 'ArrowDown' ? 1 : ev.key === 'ArrowUp' ? -1 : 0;
      if (dir && hits.length)
        ev.preventDefault(), (at = (at + dir + hits.length) % hits.length), draw(true);
      if (ev.key === 'Enter') ev.preventDefault(), pick(hits[at]);
    },
  });
  // The same `>` for a thumb: it puts the sign before what is typed, or takes it away.
  const only = h(
    'button',
    {
      type: 'button',
      class: 'icon tcommands',
      title: t('commands.only'),
      'aria-label': t('commands.only'),
      onpointerdown: (e) => e.preventDefault(),
      onclick: () => {
        const text = commandText(field.value);
        field.value = text === undefined ? `>${field.value.trim()}` : text;
        typed();
        field.focus({ preventScroll: true });
      },
    },
    icon('command'),
  );
  const el = h('div', { class: 'tsearch' }, h('div', { class: 'tfield' }, field, only), list);
  // It hangs from the bar's button, its right edge on the button's; without a button, over the tile.
  const offNapplets = watchSavedNapplets(() => draw());
  const close = openPopover(layer, button ?? api.anchor(), el, {
    panel: true,
    end: !!button,
    closed: () => {
      people?.close();
      offNapplets();
      closeSearch = undefined;
    },
  });
  closeSearch = close;
  draw();
  field.focus({ preventScroll: true });
}
