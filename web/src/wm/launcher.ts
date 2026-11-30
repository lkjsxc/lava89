// New tab page: `+` opens it as a tab, and picking a card turns that tab into the chosen view. Typing filters the
// cards in English and Japanese alike, whatever the interface language; text that names a hashtag, a person or a
// note, or is simply words to search for, is offered as a first card of its own.
import { appletChoices } from '../applets/catalog.ts';
import { installApplet, watchAppletFiles } from '../engine/applet-files.ts';
import type { Engine } from '../engine/client.ts';
import { h, replaceChildren } from '../shared/h.ts';
import { both, t } from '../shared/i18n.ts';
import { pressed } from '../shared/keys.ts';
import type { NostrLink } from '../shared/nostr-link.ts';
import type { Signal } from '../shared/signal.ts';
import { loadViewState, saveViewState } from '../shared/view-state.ts';
import { watchCustomCatalog } from '../views/custom-feed-catalog.ts';
import { type CustomTab, watchCustomTabs } from '../views/custom-feed-store.ts';
import { serves } from '../views/registry.ts';
import { customTabChoices } from './custom-tab-choices.ts';

export const NEW_TAB = 'new';
export type Choice = {
  readonly kind: string;
  readonly title: string;
  readonly section?: 'custom' | 'applets';
  readonly hint: string;
  /** Lower-case text the filter matches: both languages' labels, the id and aliases. */
  readonly search: string;
  /** State the opened tab starts with (a typed hashtag, search words, a reference). */
  readonly state?: object;
  readonly link?: NostrLink;
};
export type LauncherApi = {
  choices(): readonly Choice[];
  /** Cards made from the typed text itself (search, hashtag, a pasted npub or note). */
  typed(text: string): readonly Choice[];
  pick(choice: Choice): void;
  close(): void;
};
export type Launcher = { update(): void; focus(): void; dispose(): void };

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
  visible?: Pick<Signal<boolean>, 'get' | 'subscribe'>,
): Launcher {
  let published: readonly CustomTab[] = [];
  const state = loadViewState<{ search?: string }>(instance);
  const list = h('div');
  const installStatus = h('p', { class: 'muted', role: 'status', hidden: true });
  let installing = false;
  let disposed = false;
  const picker = h('input', { type: 'file', accept: '.wasm,application/wasm' });
  const add: Choice = {
    kind: 'applet-add',
    section: 'applets',
    title: t('applet.add'),
    hint: '',
    search: `${both('applet.section')} ${both('applet.add')}`.toLowerCase(),
  };
  const pick = (choice: Choice): void => {
    if (choice !== add) return api.pick(choice);
    if (!installing) picker.click();
  };
  const say = (message: string): void => {
    installStatus.textContent = message;
    installStatus.hidden = false;
  };
  picker.addEventListener('change', () => {
    const file = picker.files?.[0];
    picker.value = '';
    if (!file || installing) return;
    installing = true;
    installStatus.hidden = true;
    void installApplet(file)
      .then((applet) => {
        if (disposed) return;
        if (!applet) return say(t('applet.invalidFile'));
        api.pick({
          kind: 'applet',
          title: applet.name,
          hint: '',
          search: '',
          state: { id: applet.id, title: applet.name },
        });
      })
      .catch(() => say(t('applet.installFailed')))
      .finally(() => {
        installing = false;
      });
  });
  const shown = (): Choice[] => {
    const text = filter.value.trim();
    const views = [
      ...customTabChoices(published),
      ...(serves(23) ? [...appletChoices(), add] : []),
      ...api.choices(),
    ].filter((c) => matchesWords(c.search, text));
    const all = text ? [...views, ...api.typed(text)] : views;
    return all.sort((a, b) => titleRank(b.title, text) - titleRank(a.title, text));
  };
  const card = (c: Choice, first: boolean): HTMLElement =>
    h(
      'button',
      { class: first ? 'ncard first' : 'ncard', onclick: () => pick(c) },
      h('b', null, c.title),
      c.hint
        ? h('span', c.section ? { class: 'faint clip', title: c.hint } : { class: 'muted' }, c.hint)
        : null,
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
    const custom = all.filter((c) => c.section === 'custom');
    const applets = all.filter((c) => c.section === 'applets');
    const regular = all.filter((c) => !c.section);
    replaceChildren(
      list,
      custom.length
        ? h('section', null, h('h2', { class: 'custom-section' }, t('custom.yours')), grid(custom))
        : null,
      applets.length
        ? h(
            'section',
            null,
            h('h2', { class: 'custom-section' }, t('applet.section')),
            grid(applets),
          )
        : null,
      regular.length ? grid(regular) : null,
      all.length ? null : h('p', { class: 'muted' }, t('launcher.none')),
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
      if (pressed(ev, 'launcherPick') && first) pick(first);
      if (pressed(ev, 'launcherClose')) api.close();
    },
  });
  el.classList.add('launcher');
  el.replaceChildren(filter, h('span', { hidden: true }, picker), installStatus, list);
  update();
  const catalog =
    engine &&
    watchCustomCatalog(engine, (tabs) => {
      published = tabs;
      update();
    });
  const offVisible = visible?.subscribe((on) => catalog?.visible(on));
  catalog?.visible(visible?.get() ?? false);
  const offTabs = watchCustomTabs(update);
  const offApplets = watchAppletFiles(update);
  return {
    update,
    focus: () => filter.focus(),
    dispose() {
      disposed = true;
      offApplets();
      catalog?.dispose();
      offVisible?.();
      offTabs();
    },
  };
}
