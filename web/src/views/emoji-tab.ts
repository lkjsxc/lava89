import { hasActionWindows } from '../engine/action-window-types.ts';
import type { ActWatch } from '../engine/client.ts';
import { emojiSetCapability, emojiSetQuery, setEmojiSetSaved } from '../engine/emoji-sets.ts';
import { h, replaceChildren } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import { loadViewState, saveViewState } from '../shared/view-state.ts';
import { failureText } from './can.ts';
import { onCountAction } from './count-actions.ts';
import { createDiscover } from './emoji-discover.ts';
import { createFeed, isReference, settled } from './emoji-feed.ts';
import { createMaker } from './emoji-maker.ts';
import { createMine } from './emoji-mine.ts';
import { type CardEnv, type Progress, setDetail } from './emoji-tab-card.ts';
import { hubHeader, hubTab } from './hub.ts';
import { toast } from './parts.ts';
import type { ViewEnv } from './registry.ts';

export type Section = 'discover' | 'following' | 'mine' | 'create';
export type HomeState = {
  section?: Section;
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
const SCOPES = ['discover', 'following', 'mine'] as const;
type Scope = (typeof SCOPES)[number];
/** Puts `nodes` in `parent` unless they are already there in order, so a field being typed in keeps its focus. */
function put(parent: HTMLElement, nodes: readonly (Node | null)[]): void {
  const list = nodes.filter((n): n is Node => !!n);
  const same =
    list.length === parent.childNodes.length && list.every((n, i) => parent.childNodes[i] === n);
  if (!same) replaceChildren(parent, ...list);
}

export function mountEmojiTab(el: HTMLElement, env: ViewEnv): () => void {
  const state = loadViewState<HomeState>(env.instance);

  const progress = new Map<string, Progress>(); // Last 128 addressed writes, cleared on account change.
  let account = env.engine.me();
  let generation = 0;
  let preview = 3;
  let previous: Scope =
    state.section === 'mine' || state.section === 'following' ? state.section : 'discover';
  const current = (): Section =>
    account ? (state.section === 'create' ? 'create' : previous) : 'discover';
  const input = h('input', {
    class: 'hub-find',
    type: 'search',
    value: state.text ?? '',
    placeholder: t('ecat.find'),
    'aria-label': t('ecat.find'),
    spellcheck: false,
  });
  const tabs = SCOPES.map((id) => hubTab(id, `ecat.hub.${id}`, () => go(id)));
  const next = h('button', {
    class: 'btn primary hub-primary',
    'data-f': 'new-set',
    type: 'button',
    onclick: () => (account ? maker.newSet() : env.open('account')),
  });
  const head = hubHeader('view.emojis', tabs, next);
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
      if (row.saved && hasActionWindows(env.engine)) {
        void setEmojiSetSaved(env.engine, row.naddr ?? row.address, false).then((result) => {
          if (!result.ok && !result.windowManaged) toast(env.layer, failureText(result.error));
        });
        return;
      }
      const as = env.engine.me();
      const gen = generation;
      const set = (p: Progress): void => {
        if (gen !== generation || env.engine.me() !== as) return;
        progress.delete(row.address);
        progress.set(row.address, p);
        if (progress.size > 128) progress.delete(progress.keys().next().value!);
        draw();
      };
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
  const mine = createMine(home, discover.saved);
  const maker = createMaker(home);
  let watchingMine = false;
  function scopeChanged(): void {
    const section = current();
    discover.use(section);
    const needMine = !!account && (section === 'discover' || section === 'mine');
    if (needMine !== watchingMine) {
      watchingMine = needMine;
      if (needMine) mine.start();
      else mine.stop();
    }
  }
  function go(section: Section, keepReference = false): void {
    if (!keepReference && isReference(input.value)) input.value = state.text = '';
    if (section !== 'create') previous = section;
    state.section = section;
    state.detail = undefined;
    detail.close();
    save();
    scopeChanged();
    if (section === 'create') maker.start();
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
    const section = current();
    for (const tab of tabs) {
      const id = tab.dataset.section;
      const selected = id === (section === 'create' ? previous : section);
      tab.hidden = id !== 'discover' && !account;
      tab.classList.toggle('on', selected);
      tab.setAttribute('aria-selected', String(selected));
    }
    next.textContent = t(account ? 'ecat.newSet' : 'ecat.hub.signNew');
    input.hidden = !!state.detail || section === 'create';
    head.hidden = input.hidden;
    el.dataset.section = section;
    if (state.detail) {
      const open = detail.rows.find((r) => r.address === state.detail);
      const label = t(`ecat.hub.${previous}`);
      if (open) return put(body, [setDetail(open, card, closeDetail, label)]);
      return put(body, [
        h('button', { class: 'lnk ecat-back', type: 'button', onclick: closeDetail }, `‹ ${label}`),
        home.note(settled(detail.state) ? 'ecat.notFound' : 'ecat.looking'),
      ]);
    }
    if (section === 'create') {
      const back = h(
        'button',
        { class: 'lnk ecat-back', type: 'button', onclick: () => go(previous) },
        `‹ ${t(`ecat.hub.${previous}`)}`,
      );
      return put(body, [back, ...maker.body()]);
    }
    const lookup = discover.lookup();
    put(
      body,
      lookup ??
        (section === 'mine'
          ? mine.body()
          : section === 'following'
            ? discover.following()
            : front()),
    );
  }
  /** The front shows each set once: the open-ended list leaves out what the previews above it show. */
  function front(): Node[] {
    const seen = new Set<string>();
    const previews = account
      ? [...discover.following(preview, seen), ...mine.preview(preview, seen)]
      : [];
    return [...previews, ...discover.recent(seen)];
  }
  input.addEventListener('input', () => {
    state.text = input.value;
    save();
    if (current() === 'mine' && isReference(input.value)) go('discover', true);
    else discover.search();
    draw();
  });
  el.classList.add('feed', 'ecat', 'hub', 'hub-grid');
  el.tabIndex = -1;
  el.replaceChildren(h('div', { class: 'fslot' }, h('div', { class: 'fbar' }, head, input)), body);
  const resize = new ResizeObserver(([entry]) => {
    if (!entry) return;
    const width = entry.contentRect.width;
    const n = width < 440 ? 3 : width <= 820 ? 2 : 4;
    if (n !== preview) {
      preview = n;
      draw();
    }
  });
  resize.observe(el);
  scopeChanged();
  if (state.detail) detail.open(emojiSetQuery(account || undefined, state.detail));
  draw();
  const offs = [
    onCountAction((as) => {
      if (as === account && env.visible.get()) draw();
    }),
    env.engine.accounts.subscribe((a) => {
      if ((a.active ?? '') === account) return draw(); // Capability may have changed.
      account = a.active ?? '';
      generation++;
      progress.clear();
      scopeChanged();
      if (watchingMine) mine.account();
      maker.account();
      if (state.detail) detail.open(emojiSetQuery(account || undefined, state.detail), true);
      draw();
    }),
    env.engine.accountState?.subscribe(draw),
    env.visible.subscribe((on) => {
      detail.visible(on);
      discover.visible(on);
      mine.visible(on);
    }),
  ];
  return () => {
    for (const off of offs) off?.();
    detail.close();
    resize.disconnect();
    discover.dispose();
    mine.dispose();
    maker.dispose();
  };
}
