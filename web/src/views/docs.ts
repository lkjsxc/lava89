// The Docs tab: all of lava89's documentation on one page (owner, 2026-11-22). Its contents come first; an entry slides
// to its part inside the tab, and every part ends with a way back to the contents; the address bar never changes.
// What lava89 is, keys and safety, relays, filters, the shortcuts (the key table itself), the privacy policy, the
// terms and the version facts are its parts. A part is still found by its name (tab search), and opens the tab there.

import { figureOf, type Openable, openOf } from '../shared/guide-figures.ts';
import { GUIDE_PARTS, settingsReference } from '../shared/guide-parts.ts';
import { h } from '../shared/h.ts';
import { both, type Key, t } from '../shared/i18n.ts';
import { NOSTR_PARTS } from '../shared/nostr-parts.ts';
import type { Disposer } from '../shared/signal.ts';
import { loadViewState, saveViewState } from '../shared/view-state.ts';
import { rich } from './can.ts';
import { docsFigure } from './docs-figure.ts';
import { mountAbout, mountShortcuts } from './pages.ts';
import type { ViewEnv } from './registry.ts';

type Page = {
  readonly id: string;
  readonly title: Key;
  /** Prose from the string table, or a page that draws itself. */
  readonly body?: (env: ViewEnv) => readonly Key[];
  readonly mount?: (el: HTMLElement, env: ViewEnv) => Disposer;
};

export { NOSTR_PARTS };

const text = (title: Key, ...body: Key[]): Omit<Page, 'id'> => ({ title, body: () => body });
/** More entries than this and a group of the contents is folded. */
const FOLD_OVER = 12;

export const DOC_TREE: readonly { readonly title: Key; readonly pages: readonly Page[] }[] = [
  {
    title: 'docs.g.about',
    pages: [
      { id: 'what', ...text('docs.what', 'docs.what.b') },
      { id: 'about', title: 'docs.about', mount: mountAbout },
    ],
  },
  {
    title: 'docs.g.guide',
    // The user guide: one part per area of lava89, then every setting drawn from the settings schema.
    pages: [
      ...GUIDE_PARTS.map((id) => ({
        id: `guide-${id}`,
        ...text(`docs.guide.${id}` as Key, `docs.guide.${id}.b` as Key),
      })),
      {
        id: 'guide-every-setting',
        title: 'docs.guide.everySetting',
        mount: (el: HTMLElement): Disposer => {
          el.append(...prose(settingsReference()));
          return () => {};
        },
      },
    ],
  },
  {
    title: 'docs.g.use',
    pages: [
      { id: 'keys', ...text('docs.keys', 'docs.keys.b') },
      { id: 'dm', ...text('docs.dm', 'docs.dm.b') },
      { id: 'relays', ...text('docs.relays', 'docs.relays.b') },
      { id: 'search', ...text('docs.search', 'docs.search.b') },
      {
        id: 'filters',
        title: 'docs.filters',
        // The query syntax and the people list are said only where the engine serves them.
        body: (env) => [
          'docs.filters.b',
          rich(env.engine) ? 'docs.filters.rich' : 'docs.filters.plain',
        ],
      },
      { id: 'shortcuts', title: 'docs.shortcuts', mount: (el) => mountShortcuts(el) },
    ],
  },
  {
    title: 'docs.g.nostr',
    // The chapter "Nostr, explained": one short part per topic; ids are shared by both languages (tests/docs-nostr.test.ts).
    pages: NOSTR_PARTS.map((id) => ({
      id: `nostr-${id}`,
      ...text(`docs.nostr.${id}` as Key, `docs.nostr.${id}.b` as Key),
    })),
  },
  {
    title: 'docs.g.legal',
    pages: [
      { id: 'privacy', ...text('docs.privacy', 'docs.privacy.b', 'docs.previewPrivacy') },
      { id: 'terms', ...text('docs.terms', 'docs.terms.b') },
    ],
  },
];
export const DOC_PAGES: readonly Page[] = DOC_TREE.flatMap((g) => g.pages);
/** What a search for a page matches: its title in both languages and its id, in lower case. */
export const docSearch = (p: Page): string =>
  `${both(p.title)} ${p.id} docs ドキュメント`.toLowerCase();

/** Prose as elements: blank lines part paragraphs, `## ` starts a heading, lines of `- ` are a list, a block
 * `[[figure:<id>]]` is that picture, and a block `[[open:<kind>]]` a button that opens that tab, given `open`
 * (shared/guide-figures.ts). */
export function prose(
  source: string,
  open?: (kind: Openable, from: HTMLElement) => void,
): HTMLElement[] {
  return source.split('\n\n').flatMap((block) => {
    const id = figureOf(block);
    const figure = id ? docsFigure(id) : undefined;
    if (figure) return [figure];
    const kind = openOf(block);
    if (kind) {
      if (!open) return [];
      const button: HTMLButtonElement = h(
        'button',
        { class: 'btn', type: 'button', 'data-open': kind, onclick: () => open(kind, button) },
        t('docs.open', { tab: t(`view.${kind}` as Key) }),
      );
      return [h('p', { class: 'dopen' }, button)];
    }
    const lines = block.split('\n');
    const out: HTMLElement[] = [];
    if (lines[0]?.startsWith('## '))
      out.push(h('h3', { class: 'sgroup' }, lines.shift()?.slice(3)));
    if (lines.length && lines.every((l) => l.startsWith('- ')))
      out.push(
        h(
          'ul',
          null,
          lines.map((l) => h('li', null, l.slice(2))),
        ),
      );
    else if (lines.length) out.push(h('p', null, lines.join('\n')));
    return out;
  });
}

export function mountDocs(el: HTMLElement, env: ViewEnv): () => void {
  // `page`: a part to go to once, when the tab is first drawn (a page found by its name); then forgotten.
  const state = loadViewState<{ page?: string; title?: string }>(env.instance);
  const disposers: Disposer[] = [];
  const motion = (): ScrollBehavior =>
    matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
  /** Scrolls the tab, and the tab alone (the address bar never changes), to bring `target` to its top. */
  const reach = (target: HTMLElement, behavior: ScrollBehavior): void => {
    const top = target.getBoundingClientRect().top - el.getBoundingClientRect().top;
    el.scrollTo({ top: Math.max(0, el.scrollTop + top - 8), behavior });
  };
  const entry = (id: string): HTMLElement | null => toc.querySelector(`.ditem[data-page="${id}"]`);
  const part = (id: string): HTMLElement | null => el.querySelector(`.dpart[data-page="${id}"]`);
  /** The entry of the part last gone to or come back from is marked, so the reader sees where they were. */
  const mark = (id: string): void => {
    for (const b of toc.querySelectorAll<HTMLElement>('.ditem'))
      b.classList.toggle('on', b.dataset.page === id);
    const fold = entry(id)?.closest('details');
    if (fold) fold.open = true;
  };
  const go = (id: string, behavior = motion()): void => {
    const target = part(id);
    if (!target) return;
    const head = target.querySelector<HTMLElement>('.dhead') ?? target;
    mark(id);
    reach(head, behavior);
    head.focus({ preventScroll: true });
  };
  /** Back to the contents, which open the page, on the entry of the part the reader comes from. */
  const back = (id: string): void => {
    mark(id);
    el.scrollTo({ top: 0, behavior: motion() });
    entry(id)?.focus({ preventScroll: true });
  };
  const toc = h(
    'nav',
    { class: 'dtoc', 'aria-label': t('docs.contents') },
    h('h2', { class: 'dtitle' }, t('docs.contents')),
    h(
      'div',
      { class: 'dgroups' },
      DOC_TREE.map((g) => {
        const items = g.pages.map((p) =>
          h('button', { class: 'ditem', 'data-page': p.id, onclick: () => go(p.id) }, t(p.title)),
        );
        // A group too long to stand beside the others is folded to its name and count, so the first part is still in
        // view under the contents; it opens on a press, or when the reader comes back from one of its parts.
        return g.pages.length > FOLD_OVER
          ? h(
              'details',
              { class: 'dgroup dfold' },
              h(
                'summary',
                null,
                h('h3', null, t(g.title)),
                h('span', { class: 'dcount' }, String(items.length)),
              ),
              items,
            )
          : h('div', { class: 'dgroup' }, h('h3', null, t(g.title)), items);
      }),
    ),
  );
  // A tab the prose names comes forward if the workspace has it, or opens right after this one.
  const openTab = (kind: Openable, from: HTMLElement): void =>
    env.go ? env.go(kind) : env.open(kind, undefined, { from });
  const body = (p: Page): HTMLElement => {
    const box = h('div', { class: 'dbody' });
    if (p.mount) disposers.push(p.mount(box, env));
    else box.append(...(p.body?.(env) ?? []).flatMap((key) => prose(t(key), openTab)));
    return box;
  };
  const parts = DOC_PAGES.map((p, i) => {
    const next = DOC_PAGES[i + 1];
    return h(
      'section',
      { class: 'dpart', 'data-page': p.id },
      h('h2', { class: 'dhead', tabIndex: -1 }, t(p.title)),
      body(p),
      h('button', { class: 'dback', onclick: () => back(p.id) }, `↑ ${t('docs.contents')}`),
      // Reading on: the part that follows, by its name, so nobody has to go back to the contents to continue.
      next
        ? h(
            'button',
            { class: 'dnext', onclick: () => go(next.id) },
            `${t('docs.next', { title: t(next.title) })} →`,
          )
        : null,
    );
  });
  // What the filters part says depends on what the engine serves.
  const filters = parts.find((x) => x.dataset.page === 'filters');
  const redraw = (): void => {
    const p = DOC_PAGES.find((x) => x.id === 'filters');
    filters?.querySelector('.dbody')?.replaceWith(body(p as Page));
  };
  el.classList.add('docs');
  el.tabIndex = -1;
  el.replaceChildren(h('article', { class: 'dpage' }, toc, ...parts));
  // One page, one name: Documentation.
  delete state.title;
  saveViewState(env.instance, state);
  env.setTitle(t('view.docs'));
  // The part asked for is gone to once the tab has its size, before a stored reading place is put back.
  const pending = state.page && state.page !== DOC_PAGES[0]?.id ? state.page : undefined;
  const sized = new ResizeObserver(() => {
    if (!el.clientHeight) return;
    sized.disconnect();
    if (pending) go(pending, 'auto');
    delete state.page;
    saveViewState(env.instance, state);
  });
  sized.observe(el);
  const off = env.engine.info.subscribe(redraw);
  return () => {
    off();
    sized.disconnect();
    for (const dispose of disposers) dispose();
  };
}
