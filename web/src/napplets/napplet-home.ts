import type { NappletManifest } from '../engine/protocol.ts';
import { h, replaceChildren } from '../shared/h.ts';
import { both, t } from '../shared/i18n.ts';
import { onPerson } from '../shared/people.ts';
import { loadViewState, saveViewState } from '../shared/view-state.ts';
import { type CollectionSection, createEventCollection } from '../views/event-collection.ts';
import { plainName } from '../views/parts.ts';
import type { ViewEnv } from '../views/registry.ts';
import { type Choice, matchesWords } from '../wm/launcher.ts';
import {
  bundledNappletEvents,
  LAVA89,
  nappletChoices,
  personOf,
  watchSavedNapplets,
} from './napplet-catalog.ts';
import { watchAuthorNapplets, watchNappletCatalog } from './napplet-catalog-watch.ts';
import {
  chipButton,
  choiceId,
  nappletSectionHeading,
  partition,
  pickStatus,
  reactorLine,
  topTags,
} from './napplet-home-picks.ts';
import { createNappletHomeRows } from './napplet-home-rows.ts';
import { createNappletPaste } from './napplet-paste.ts';
import { type NappletPicksSnapshot, watchNappletPicks } from './napplet-picks.ts';

type Tab = { search?: string; author?: string; tag?: string; only?: string };
const SECTIONS = [
  ['reacted', 'napplets.reacted'],
  ['following', 'napplets.following'],
  ['saved', 'napplets.savedSection'],
  ['yours', 'napplets.yours'],
  ['all', 'napplets.catalogSection'],
] as const;

export function mountNappletHome(el: HTMLElement, env: ViewEnv): () => void {
  const state = loadViewState<Tab>(env.instance);
  let found: readonly NappletManifest[] = [];
  let theirs: readonly NappletManifest[] = [];
  let followedAuthors: ReadonlySet<string> = new Set();
  let picks: NappletPicksSnapshot = { state: 'loading', picks: [] };
  let stopAuthor: (() => void) | undefined;
  let authorAccount = env.engine.me();
  let seeded = false;
  let disposed = false;
  const collection = createEventCollection(el, env, draw);
  const noteRows = createNappletHomeRows(env, el, draw);
  const empty = h('div', { class: 'fstate muted', role: 'status' });
  const headings = new Map(
    SECTIONS.map(([key, title]) => [
      key,
      nappletSectionHeading(title, () => {
        state.only = state.only ? undefined : key;
        saveViewState(env.instance, state);
        el.scrollTop = 0;
        draw();
      }),
    ]),
  );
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
    class: 'wide napplet-filter',
    value: state.search ?? '',
    placeholder: t('napplets.filter'),
    'aria-label': t('napplets.filter'),
    oninput: () => {
      state.search = filter.value;
      saveViewState(env.instance, state);
      draw();
    },
  });
  const publisher = (c: Choice): string => c.manifest?.author ?? LAVA89;
  const nameOf = (key: string): string => {
    if (key === LAVA89) return LAVA89;
    if (key === env.engine.me()) return t('napplets.you');
    return plainName(personOf(key));
  };
  const shown = (): boolean => !disposed && env.visible.get() && !document.hidden;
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
    if (!shown()) return releaseAuthor();
    const author = state.author;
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
  const drawPeople = (all: readonly Choice[]): void => {
    const keys = [...new Set([...all.map(publisher), ...(state.author ? [state.author] : [])])];
    people.hidden = keys.length < 2;
    const chip = (key: string | undefined, label: string): HTMLElement =>
      chipButton(key === state.author, label, () => {
        state.author = key;
        saveViewState(env.instance, state);
        releaseAuthor();
        theirs = [];
        syncAuthor();
        draw();
      });
    replaceChildren(
      people,
      chip(undefined, t('napplets.everyone')),
      keys.map((k) => chip(k, nameOf(k))),
    );
  };
  const drawTags = (all: readonly Choice[]): void => {
    const top = topTags(all, state.tag);
    tags.hidden = top.length < 2;
    const chip = (key: string | undefined, label: string): HTMLElement =>
      chipButton(key === state.tag, label, () => {
        state.tag = key;
        saveViewState(env.instance, state);
        draw();
      });
    replaceChildren(
      tags,
      chip(undefined, t('napplets.allTags')),
      top.map(([tag]) => chip(tag, tag)),
    );
  };
  function draw(): void {
    if (!shown()) return;
    const words = filter.value.trim();
    const every = nappletChoices([
      ...found,
      ...theirs,
      ...picks.picks.flatMap((p) => (p.manifest ? [p.manifest] : [])),
    ]);
    drawPeople(every);
    const byPerson = every.filter((c) => !state.author || publisher(c) === state.author);
    drawTags(byPerson);
    const all = byPerson.filter(
      (c) =>
        (!state.tag || c.manifest?.tags?.includes(state.tag)) &&
        matchesWords(`${c.search} ${both('napplets.home')}`, words),
    );
    const me = env.engine.me();
    const { reacted, followed, saved, yours, others, details } = partition(
      all,
      picks.picks,
      followedAuthors,
      me,
    );
    const choices = [reacted, followed, saved, yours, others];
    const preview = collection.preview();
    const groups = SECTIONS.flatMap(([id], i) => {
      if (state.only && state.only !== id) return [];
      const items = choices[i] ?? [];
      const ids = (state.only ? items : items.slice(0, preview)).flatMap(
        (choice) => choiceId(choice) ?? [],
      );
      return [{ id, count: items.length, ids }];
    });
    const projected = noteRows.select(groups.flatMap(({ ids }) => ids));
    const sections = groups.flatMap(({ id, count, ids }): CollectionSection[] => {
      const rows = ids.flatMap((key) => projected.get(key) ?? []);
      const waiting = ids.length > rows.length && noteRows.loading();
      const narrowed = Boolean(words || state.author || state.tag);
      const pending =
        id === 'reacted' && !narrowed
          ? picks.picks
              .filter((p) => p.source === 'reacted' && p.resolution === 'loading')
              .slice(0, Math.max(0, (state.only ? 64 : preview) - ids.length))
          : [];
      const status = id === 'reacted' ? pickStatus(picks.state, narrowed, count) : undefined;
      if (!rows.length && !waiting && !status && !pending.length && !state.only) return [];
      const { heading, toggle } = headings.get(id)!;
      toggle.hidden = !state.only && count <= preview;
      const label = t(state.only ? 'napplets.back' : 'napplets.seeAll');
      if (toggle.textContent !== label) toggle.textContent = label;
      const key =
        status ??
        (waiting || pending.length ? 'feed.loading' : !rows.length ? 'feed.empty' : undefined);
      return [
        {
          id,
          heading,
          rows,
          detail: (row) => {
            const match = details.get(row.id);
            return match ? reactorLine(match, me) : null;
          },
          status: key
            ? h(
                'div',
                { class: 'fstate muted', role: 'status' },
                t(key),
                pending.map((pick) => reactorLine(pick, me)),
              )
            : null,
        },
      ];
    });
    collection.draw(sections);
    empty.textContent = sections.length
      ? ''
      : t(noteRows.loading() ? 'feed.loading' : 'feed.empty');
  }
  el.classList.add('launcher', 'napplets-home');
  el.replaceChildren(
    h('div', { class: 'napplet-tools' }, filter, people, tags, createNappletPaste(env)),
    collection.element,
    empty,
  );
  const catalog = watchNappletCatalog(
    env.engine,
    (results, followed) => {
      found = results;
      followedAuthors = followed;
      draw();
    },
    el,
  );
  const watchedPicks = watchNappletPicks(
    env.engine,
    (snapshot) => {
      picks = snapshot;
      draw();
    },
    el,
  );
  const visibility = (): void => {
    const on = shown();
    if (on && !seeded) {
      seeded = true;
      env.engine.napplets?.seed(bundledNappletEvents());
    }
    syncAuthor();
    catalog.visible(on);
    watchedPicks.visible(on);
    if (on) draw();
    else noteRows.dispose();
  };
  const offVisible = env.visible.subscribe(visibility);
  const offAccount = env.engine.accounts.subscribe(() => {
    syncAuthor();
    draw();
  });
  document.addEventListener('visibilitychange', visibility);
  visibility();
  const offSaved = watchSavedNapplets(draw);
  let personQueued = false;
  const offPeople = onPerson(() => {
    if (personQueued || !shown()) return;
    personQueued = true;
    queueMicrotask(() => {
      personQueued = false;
      draw();
    });
  });
  return () => {
    disposed = true;
    collection.dispose();
    noteRows.dispose();
    releaseAuthor();
    offSaved();
    offPeople();
    offVisible();
    offAccount();
    document.removeEventListener('visibilitychange', visibility);
    catalog.dispose();
    watchedPicks.dispose();
  };
}
