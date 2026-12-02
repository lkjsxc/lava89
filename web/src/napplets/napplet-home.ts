// Napplet Home: the tab the New tab page's Napplets row opens. Saved napplets first, then the catalog (lava89's own
// and the signed programs of the people the reader follows), each with the name, muted author and faint description
// of the New tab cards, and an About button. A filter narrows both lists; a field opens a pasted napplet address.
import type { NappletManifest } from '../engine/protocol.ts';
import { h, replaceChildren } from '../shared/h.ts';
import { both, t } from '../shared/i18n.ts';
import { pressed } from '../shared/keys.ts';
import { loadViewState, saveViewState } from '../shared/view-state.ts';
import type { ViewEnv } from '../views/registry.ts';
import { type Choice, matchesWords } from '../wm/launcher.ts';
import { showNappletAbout } from './napplet-about.ts';
import {
  builtinNapplet,
  nappletChoices,
  pastedNapplet,
  watchNappletCatalog,
  watchSavedNapplets,
} from './napplet-catalog.ts';

type Tab = { search?: string };
type Bundled = { id?: string; ref?: string };

export function mountNappletHome(el: HTMLElement, env: ViewEnv): () => void {
  const state = loadViewState<Tab>(env.instance);
  let found: readonly NappletManifest[] = [];
  let dismiss: (() => void) | undefined;
  let job: AbortController | undefined;
  const list = h('div');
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
    const all = nappletChoices(found).filter((c) =>
      matchesWords(`${c.search} ${both('napplets.home')}`, words),
    );
    replaceChildren(
      list,
      section(
        t('napplets.savedSection'),
        all.filter((c) => c.saved),
      ),
      section(
        t('napplets.catalogSection'),
        all.filter((c) => !c.saved),
      ),
      all.length ? null : h('p', { class: 'muted' }, t('launcher.none')),
    );
  }
  el.classList.add('launcher', 'napplets-home');
  el.replaceChildren(filter, paste, list);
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
    const on = env.visible.get() && !document.hidden;
    catalog.visible(on);
    if (!on) {
      job?.abort();
      dismiss?.();
      dismiss = undefined;
    }
  };
  const offVisible = env.visible.subscribe(visibility);
  document.addEventListener('visibilitychange', visibility);
  visibility();
  const offSaved = watchSavedNapplets(draw);
  return () => {
    dismiss?.();
    job?.abort();
    offSaved();
    offVisible();
    document.removeEventListener('visibilitychange', visibility);
    catalog.dispose();
  };
}
