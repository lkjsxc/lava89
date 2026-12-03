// Napplet Home: the tab the New tab page's Napplets row opens, a discovery page. Search leads; then the napplets
// people you follow reacted to (with who), those of the people you follow, saved, your own and every other one, each
// shown once, with the name, muted author and faint description of the New tab cards, and an About button. One
// person's napplets are the same view with `author` set: the person row below the filter field (and a profile's
// menu) sets it; a tag row narrows by tag. A field at the end opens a pasted napplet address.
import type { NappletManifest } from '../engine/protocol.ts';
import { h, replaceChildren } from '../shared/h.ts';
import { both, t } from '../shared/i18n.ts';
import { pressed } from '../shared/keys.ts';
import { onPerson } from '../shared/people.ts';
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
  personOf,
  watchAuthorNapplets,
  watchNappletCatalog,
  watchSavedNapplets,
} from './napplet-catalog.ts';
import {
  chipButton,
  dense,
  type Hooks,
  nappletCard,
  PREVIEW,
  partition,
  pickedBody,
  sectionOf,
  topTags,
} from './napplet-home-picks.ts';
import { type NappletPicksSnapshot, watchNappletPicks } from './napplet-picks.ts';

type Tab = { search?: string; author?: string; tag?: string; only?: string };
type Bundled = { id?: string; ref?: string };

export function mountNappletHome(el: HTMLElement, env: ViewEnv): () => void {
  const state = loadViewState<Tab>(env.instance);
  let found: readonly NappletManifest[] = [];
  let theirs: readonly NappletManifest[] = [];
  let reacted: NappletPicksSnapshot = { state: 'loading', picks: [] };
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
  const tags = h('div', {
    class: 'pkinds npeople ntags',
    role: 'group',
    'aria-label': t('napplets.tags'),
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
  const hooks: Hooks = {
    get me() {
      return env.engine.me();
    },
    open: (c) => env.open('napplet', c.state),
    about: (c) => void about(c),
  };
  const publisher = (c: Choice): string => c.manifest?.author ?? LAVA89;
  const nameOf = (key: string): string => {
    if (key === LAVA89) return LAVA89;
    if (key === env.engine.me()) return t('napplets.you');
    return plainName(personOf(key));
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
      chipButton(key === state.author, label, () => setAuthor(key));
    replaceChildren(
      people,
      chip(undefined, t('napplets.everyone')),
      keys.map((k) => chip(k, nameOf(k))),
    );
  };
  const setTag = (tag: string | undefined): void => {
    state.tag = tag;
    draw();
  };
  const drawTags = (all: readonly Choice[]): void => {
    const top = topTags(all, state.tag);
    // Nothing to choose between with fewer than two tags.
    tags.hidden = top.length < 2;
    const chip = (key: string | undefined, label: string): HTMLElement =>
      chipButton(key === state.tag, label, () => setTag(key));
    replaceChildren(
      tags,
      chip(undefined, t('napplets.allTags')),
      top.map(([tag]) => chip(tag, tag)),
    );
  };
  function draw(): void {
    state.search = filter.value;
    saveViewState(env.instance, state);
    const words = filter.value.trim();
    const every = nappletChoices([
      ...found,
      ...theirs,
      ...reacted.picks.flatMap((p) => (p.manifest ? [p.manifest] : [])),
    ]);
    drawPeople(every);
    drawTags(every.filter((c) => !state.author || publisher(c) === state.author));
    const all = every.filter(
      (c) =>
        (!state.author || publisher(c) === state.author) &&
        (!state.tag || c.manifest?.tags?.includes(state.tag)) &&
        matchesWords(`${c.search} ${both('napplets.home')}`, words),
    );
    const me = env.engine.me();
    const everyone = Boolean(state.only);
    const top = pickedBody(
      reacted,
      all,
      Boolean(words || state.author || state.tag),
      hooks,
      everyone,
    );
    const { followed, saved, yours, others } = partition(
      all,
      new Set(reacted.picks.flatMap((p) => (p.source === 'reacted' && p.manifest ? [p.key] : []))),
      me,
    );
    const part = (key: string, title: string, body: Node | null): HTMLElement | null =>
      state.only && state.only !== key
        ? null
        : sectionOf(title, body, state.only === key, () => {
            state.only = state.only ? undefined : key;
            draw();
          });
    const cards = (key: string, title: string, items: readonly Choice[]): HTMLElement | null =>
      part(
        key,
        title,
        dense((everyone ? items : items.slice(0, PREVIEW)).map((c) => nappletCard(c, hooks))),
      );
    replaceChildren(
      list,
      part('reacted', t('napplets.reacted'), top),
      cards('following', t('napplets.following'), followed),
      cards('saved', t('napplets.savedSection'), saved),
      cards('yours', t('napplets.yours'), yours),
      cards('all', t('napplets.catalogSection'), others),
      all.length || top ? null : h('p', { class: 'muted' }, t('launcher.none')),
    );
  }
  el.classList.add('launcher', 'napplets-home');
  el.replaceChildren(filter, people, tags, list, paste);
  draw();
  const catalog = watchNappletCatalog(
    env.engine,
    (results) => {
      found = results;
      draw();
    },
    el,
  );
  const picks = watchNappletPicks(
    env.engine,
    (snapshot) => {
      reacted = snapshot;
      draw();
    },
    el,
  );
  const visibility = (): void => {
    const on = shown();
    syncAuthor();
    catalog.visible(on);
    picks.visible(on);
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
  // A name that was a short key becomes the real one when its profile arrives.
  let redraw = false;
  const offPeople = onPerson(() => {
    if (redraw) return;
    redraw = true;
    queueMicrotask(() => {
      redraw = false;
      draw();
    });
  });
  return () => {
    dismiss?.();
    job?.abort();
    releaseAuthor();
    offSaved();
    offPeople();
    offVisible();
    offAccount();
    document.removeEventListener('visibilitychange', visibility);
    catalog.dispose();
    picks.dispose();
  };
}
