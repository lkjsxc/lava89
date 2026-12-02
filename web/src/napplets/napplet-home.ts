// Napplet Home: the tab the New tab page's Napplets row opens. Saved napplets first, then the reader's own, then
// those of the people they follow, then lava89's, each with the name, muted author and faint description of the New
// tab cards, and an About button. One person's napplets are the same view with `author` set: the person row below the
// filter field (and a profile's menu) sets it. A field opens a pasted napplet address.
import type { NappletManifest } from '../engine/protocol.ts';
import { h, replaceChildren } from '../shared/h.ts';
import { both, t } from '../shared/i18n.ts';
import { pressed } from '../shared/keys.ts';
import { knownPerson } from '../shared/people.ts';
import { loadViewState, saveViewState } from '../shared/view-state.ts';
import { plainName } from '../views/parts.ts';
import type { ViewEnv } from '../views/registry.ts';
import { type Choice, matchesWords } from '../wm/launcher.ts';
import { showNappletAbout } from './napplet-about.ts';
import {
  builtinNapplet,
  LAVA89,
  nappletChoices,
  pastedNapplet,
  watchAuthorNapplets,
  watchNappletCatalog,
  watchSavedNapplets,
} from './napplet-catalog.ts';

type Tab = { search?: string; author?: string };
type Bundled = { id?: string; ref?: string };

export function mountNappletHome(el: HTMLElement, env: ViewEnv): () => void {
  const state = loadViewState<Tab>(env.instance);
  let found: readonly NappletManifest[] = [];
  let theirs: readonly NappletManifest[] = [];
  let stopAuthor: (() => void) | undefined;
  let authorAccount = env.engine.me();
  let dismiss: (() => void) | undefined;
  let job: AbortController | undefined;
  const list = h('div');
  const people = h('div', {
    class: 'pkinds npeople',
    role: 'group',
    'aria-label': t('napplets.people'),
  });
  const filter = h('input', {
    type: 'search',
    class: 'wide',
    value: state.search ?? '',
    placeholder: t('napplets.filter'),
    'aria-label': t('napplets.filter'),
    oninput: () => draw(),
  });
  const reference = h('input', {
    type: 'search',
    class: 'wide',
    placeholder: t('napplet.input'),
    'aria-label': t('napplet.input'),
  });
  const openPasted = (): void => {
    const ref = pastedNapplet(reference.value);
    if (ref) env.open('napplet', { ref });
    else {
      reference.setCustomValidity(t('napplet.missing'));
      reference.reportValidity();
    }
  };
  reference.addEventListener('input', () => reference.setCustomValidity(''));
  reference.addEventListener('keydown', (e) => void (pressed(e, 'launcherPick') && openPasted()));
  const paste = h(
    'div',
    { class: 'napplet-open' },
    reference,
    h('button', { type: 'button', class: 'btn', onclick: openPasted }, t('napplet.open')),
  );
  // lava89's own napplets carry no parsed manifest until the engine has loaded them: About loads one on demand.
  async function about(c: Choice): Promise<void> {
    dismiss?.();
    dismiss = undefined;
    let manifest = c.manifest;
    if (!manifest) {
      const s = c.state as Bundled | undefined;
      const bundle = builtinNapplet(s?.id, s?.ref);
      job?.abort();
      job = new AbortController();
      const { signal } = job;
      const loaded =
        bundle && (await env.engine.napplets?.load(bundle.event, { bundled: bundle.html, signal }));
      if (signal.aborted || !loaded || 'fault' in loaded) return;
      manifest = loaded.manifest;
    }
    dismiss = showNappletAbout(env, manifest, c.title, el);
  }
  const card = (c: Choice): HTMLElement =>
    h(
      'div',
      { class: 'ncard napplet-card' },
      h(
        'button',
        { type: 'button', class: 'napplet-pick', onclick: () => env.open('napplet', c.state) },
        h('b', null, c.title),
        c.author ? h('span', { class: 'muted clip', title: c.author }, c.author) : null,
        c.hint ? h('span', { class: 'faint clip', title: c.hint }, c.hint) : null,
      ),
      h(
        'button',
        { type: 'button', class: 'btn napplet-about-open', onclick: () => void about(c) },
        t('napplet.about'),
      ),
    );
  const publisher = (c: Choice): string => c.manifest?.author ?? LAVA89;
  const nameOf = (key: string): string => {
    if (key === LAVA89) return LAVA89;
    if (key === env.engine.me()) return t('napplets.you');
    const person = knownPerson(key);
    return person ? plainName(person) : key.slice(0, 12);
  };
  const shown = (): boolean => env.visible.get() && !document.hidden;
  const releaseAuthor = (): void => {
    stopAuthor?.();
    stopAuthor = undefined;
  };
  const syncAuthor = (): void => {
    const account = env.engine.me();
    if (account !== authorAccount) {
      authorAccount = account;
      releaseAuthor();
      theirs = [];
    }
    if (!shown()) {
      releaseAuthor();
      return;
    }
    const author = state.author;
    // A profile entry can name someone outside the follow list.
    if (stopAuthor || !author || author === LAVA89) return;
    stopAuthor = watchAuthorNapplets(
      env.engine,
      author,
      (results) => {
        theirs = results;
        draw();
      },
      el,
    );
  };
  const setAuthor = (author: string | undefined): void => {
    state.author = author;
    releaseAuthor();
    theirs = [];
    syncAuthor();
    draw();
  };
  const drawPeople = (all: readonly Choice[]): void => {
    const keys = [...new Set([...all.map(publisher), ...(state.author ? [state.author] : [])])];
    // Nothing to choose between while one publisher is all there is.
    people.hidden = keys.length < 2;
    const chip = (key: string | undefined, label: string): HTMLElement =>
      h(
        'button',
        {
          type: 'button',
          class: key === state.author ? 'pkind on' : 'pkind',
          'aria-pressed': String(key === state.author),
          onclick: () => setAuthor(key),
        },
        label,
      );
    replaceChildren(
      people,
      chip(undefined, t('napplets.everyone')),
      keys.map((k) => chip(k, nameOf(k))),
    );
  };
  const section = (title: string, items: readonly Choice[]): HTMLElement | null =>
    items.length
      ? h(
          'section',
          null,
          h('h2', { class: 'napplet-section' }, title),
          h('div', { class: 'ngrid' }, items.map(card)),
        )
      : null;
  function draw(): void {
    state.search = filter.value;
    saveViewState(env.instance, state);
    const words = filter.value.trim();
    const every = nappletChoices([...found, ...theirs]);
    drawPeople(every);
    const all = every.filter(
      (c) =>
        (!state.author || publisher(c) === state.author) &&
        matchesWords(`${c.search} ${both('napplets.home')}`, words),
    );
    const me = env.engine.me();
    const rest = all.filter((c) => !c.saved);
    replaceChildren(
      list,
      section(
        t('napplets.savedSection'),
        all.filter((c) => c.saved),
      ),
      section(
        t('napplets.yours'),
        rest.filter((c) => me && c.manifest?.author === me),
      ),
      section(
        t('napplets.following'),
        rest.filter((c) => c.manifest && c.manifest.author !== me),
      ),
      section(
        t('napplets.catalogSection'),
        rest.filter((c) => !c.manifest),
      ),
      all.length ? null : h('p', { class: 'muted' }, t('launcher.none')),
    );
  }
  el.classList.add('launcher', 'napplets-home');
  el.replaceChildren(filter, people, paste, list);
  draw();
  const catalog = watchNappletCatalog(
    env.engine,
    (results) => {
      found = results;
      draw();
    },
    el,
  );
  const visibility = (): void => {
    const on = shown();
    syncAuthor();
    catalog.visible(on);
    if (!on) {
      job?.abort();
      dismiss?.();
      dismiss = undefined;
    }
  };
  const offVisible = env.visible.subscribe(visibility);
  const offAccount = env.engine.accounts.subscribe(syncAuthor);
  document.addEventListener('visibilitychange', visibility);
  visibility();
  const offSaved = watchSavedNapplets(draw);
  return () => {
    dismiss?.();
    job?.abort();
    releaseAuthor();
    offSaved();
    offVisible();
    offAccount();
    document.removeEventListener('visibilitychange', visibility);
    catalog.dispose();
  };
}
