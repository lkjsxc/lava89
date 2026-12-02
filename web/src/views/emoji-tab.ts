// The Custom emoji home (owner, 2026-12-02 17:19 JST: 「メインページみたいな感じ」): three parts, like the app's own
// pages. Discover looks through public sets (recent, by creator, from people the reader follows), Mine keeps what the
// reader saved and made, Create makes or edits a set. A set opens in place, from any part. Everything the engine knows
// comes from `engine/emoji-sets.ts`; these files only draw it.

import type { ActWatch } from '../engine/client.ts';
import { emojiSetCapability, emojiSetQuery, setEmojiSetSaved } from '../engine/emoji-sets.ts';
import { h, replaceChildren } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import { loadViewState, saveViewState } from '../shared/view-state.ts';
import { createDiscover } from './emoji-discover.ts';
import { createFeed, settled } from './emoji-feed.ts';
import { createMaker } from './emoji-maker.ts';
import { createMine } from './emoji-mine.ts';
import { type CardEnv, type Progress, setDetail } from './emoji-tab-card.ts';
import type { ViewEnv } from './registry.ts';

export type Section = 'discover' | 'mine' | 'create';
export type Mode = 'recent' | 'creators' | 'following';
export type HomeState = {
  section?: Section;
  mode?: Mode;
  creator?: string;
  text?: string;
  detail?: string;
};
export type Home = {
  readonly env: ViewEnv;
  readonly state: HomeState;
  readonly card: CardEnv;
  save(): void;
  draw(): void;
  go(section: Section): void;
  note(key: Key, vars?: Record<string, string>): HTMLElement;
  /** Bumped on every account change; work started under an older one draws nothing. */
  generation(): number;
};
/** One of the three parts: what it puts under the switch, its body, and the queries it holds while shown. */
export type Part = {
  bar(): Node | null;
  body(): Node[];
  start(): void;
  stop(): void;
  account(): void;
  visible(on: boolean): void;
  dispose(): void;
};
const SECTIONS: readonly Section[] = ['discover', 'mine', 'create'];
/** Puts `nodes` in `parent` unless they are already there in order, so a field being typed in keeps its focus. */
function put(parent: HTMLElement, nodes: readonly (Node | null)[]): void {
  const list = nodes.filter((n): n is Node => !!n);
  const same =
    list.length === parent.childNodes.length && list.every((n, i) => parent.childNodes[i] === n);
  if (!same) replaceChildren(parent, ...list);
}

export function mountEmojiTab(el: HTMLElement, env: ViewEnv): () => void {
  const state = loadViewState<HomeState>(env.instance);
  if (!SECTIONS.includes(state.section as Section)) state.section = 'discover';
  const progress = new Map<string, Progress>(); // Bounded by the shown sets; emptied on account change.
  let account = env.engine.me();
  let generation = 0;
  const nav = h('div', { class: 'ecat-nav', role: 'tablist', 'aria-label': t('view.emojis') });
  const bar = h('div', { class: 'ecat-bar' });
  const body = h('div', { class: 'ecat-body' });
  const detail = createFeed(env, () => draw());

  const card: CardEnv = {
    env,
    capability: () => emojiSetCapability(env.engine),
    progress: (row) => progress.get(row.address),
    own: (row) => !!account && row.author.pubkey === account,
    edit: (row) => maker.edit(row),
    open(row) {
      state.detail = row.address;
      save();
      detail.open(emojiSetQuery(env.engine.me() || undefined, row.address));
      draw();
      el.scrollTop = 0;
    },
    toggle(row) {
      const as = env.engine.me();
      const gen = generation;
      const set = (p: Progress): void =>
        void (
          gen === generation &&
          env.engine.me() === as &&
          (progress.set(row.address, p), draw())
        );
      let n = 0;
      const watch: ActWatch = {
        signed: () => set({ phase: 'sending', n }),
        delivery: (relays) => {
          n = relays.filter((r) => r.state === 'ok').length;
          set({ phase: n ? 'saved' : 'sending', n });
        },
      };
      set({ phase: 'signing', n });
      void setEmojiSetSaved(env.engine, row.naddr ?? row.address, !row.saved, watch)
        .then((res) => {
          n = res.delivery ? res.delivery.filter((r) => r.state === 'ok').length : n;
          set(
            res.ok && n > 0
              ? { phase: 'saved', n }
              : { phase: 'failed', n, error: res.error ?? { code: 'relay-unreachable' } },
          );
        })
        .catch(() => set({ phase: 'failed', n, error: { code: 'internal' } }));
    },
  };
  const save = (): void => saveViewState(env.instance, state);
  const home: Home = {
    env,
    state,
    card,
    save,
    draw: () => draw(),
    go: (section) => go(section),
    note: (key, vars) => h('div', { class: 'fstate muted', role: 'status' }, t(key, vars)),
    generation: () => generation,
  };
  const discover = createDiscover(home);
  const mine = createMine(home);
  const maker = createMaker(home);
  const parts = { discover, mine, create: maker };

  function go(section: Section): void {
    if (state.section !== section) parts[state.section ?? 'discover'].stop();
    state.section = section;
    state.detail = undefined;
    detail.close();
    save();
    parts[section].start();
    draw();
    el.scrollTop = 0;
  }
  const closeDetail = (): void => {
    state.detail = undefined;
    save();
    detail.close();
    draw();
  };
  function draw(): void {
    const section = state.section ?? 'discover';
    for (const b of nav.children) {
      const on = (b as HTMLElement).dataset.section === section;
      b.className = on ? 'chip on' : 'chip';
      b.setAttribute('aria-selected', String(on));
    }
    el.dataset.section = section;
    if (state.detail) {
      el.classList.add('is-detail');
      replaceChildren(bar);
      const open = detail.rows.find((r) => r.address === state.detail);
      replaceChildren(
        body,
        open ? setDetail(open, card, closeDetail, t(`ecat.back.${section}`)) : null,
      );
      if (!open) {
        body.append(
          h(
            'button',
            { class: 'lnk ecat-back', type: 'button', onclick: closeDetail },
            `‹ ${t(`ecat.back.${section}`)}`,
          ),
          home.note(settled(detail.state) ? 'ecat.notFound' : 'ecat.looking'),
        );
      }
      return;
    }
    el.classList.remove('is-detail');
    const part = parts[section];
    put(bar, [part.bar()]);
    put(body, part.body());
  }
  for (const section of SECTIONS)
    nav.append(
      h(
        'button',
        {
          class: 'chip',
          type: 'button',
          role: 'tab',
          'data-section': section,
          onclick: () => go(section),
        },
        t(`ecat.section.${section}`),
      ),
    );
  el.classList.add('feed', 'ecat');
  el.tabIndex = -1;
  el.replaceChildren(
    h('div', { class: 'fslot' }, h('div', { class: 'fbar ecat-head-bar' }, nav, bar)),
    body,
  );
  parts[state.section ?? 'discover'].start();
  if (state.detail) detail.open(emojiSetQuery(account || undefined, state.detail));
  draw();
  const offs = [
    env.engine.accounts.subscribe((a) => {
      if ((a.active ?? '') === account) return draw(); // Capability may have changed.
      account = a.active ?? '';
      generation++;
      progress.clear();
      for (const part of Object.values(parts)) part.account();
      if (state.detail) detail.open(emojiSetQuery(account || undefined, state.detail), true);
      draw();
    }),
    env.engine.accountState?.subscribe(draw),
    env.visible.subscribe((on) => {
      detail.visible(on);
      for (const part of Object.values(parts)) part.visible(on);
    }),
  ];
  return () => {
    for (const off of offs) off?.();
    detail.close();
    for (const part of Object.values(parts)) part.dispose();
  };
}
