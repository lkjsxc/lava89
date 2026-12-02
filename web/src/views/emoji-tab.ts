// The Custom emoji tab: a calm way to look through public emoji sets (a bounded sample from the reader's relays, not
// a global index), find one by its address, read what is in it and save it to the reader's own emoji. Everything
// the engine knows comes from `engine/emoji-sets.ts`; this file only draws it.

import type { ActWatch, Subscription } from '../engine/client.ts';
import {
  emojiSetCapability,
  emojiSetQuery,
  filterEmojiSets,
  isEmojiDiscoveryRow,
  setEmojiSetSaved,
} from '../engine/emoji-sets.ts';
import { applyOps } from '../engine/ops.ts';
import type { EmojiDiscoveryRow, SubState } from '../engine/protocol.ts';
import { h, replaceChildren } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { loadViewState, saveViewState } from '../shared/view-state.ts';
import { type CardEnv, type Progress, setCard, setDetail } from './emoji-tab-card.ts';
import type { ViewEnv } from './registry.ts';

type Saved = { text?: string; filter?: 'all' | 'saved'; detail?: string };
const WINDOW = 100; // The engine's catalog holds at most 96 sets.
/** A pasted coordinate or naddr is looked up directly; the engine decides whether it is valid. */
export const isReference = (text: string): boolean => /^(nostr:)?naddr1|^30030:/i.test(text.trim());
const settled = (s: SubState | undefined): boolean =>
  !!s && (s.phase === 'done' || (s.phase === 'live' && s.relaysAnswered >= s.relaysAsked));

/** One engine subscription whose rows are kept for drawing; reopened by `open`. */
function follow(env: ViewEnv, changed: () => void) {
  let sub: Subscription | undefined;
  const feed = {
    rows: [] as readonly EmojiDiscoveryRow[],
    state: undefined as SubState | undefined,
  };
  return {
    feed,
    open(reference?: string): void {
      sub?.close();
      feed.rows = [];
      feed.state = undefined;
      const account = env.engine.me() || undefined;
      sub = env.engine.open(emojiSetQuery(account, reference), {
        rows: (rows) => ((feed.rows = rows.filter(isEmojiDiscoveryRow)), changed()),
        patch: (ops) => (
          (feed.rows = applyOps(feed.rows, ops).filter(isEmojiDiscoveryRow)), changed()
        ),
        state: (s) => ((feed.state = s), changed()),
      });
      sub.window('top', 0, WINDOW);
      sub.visible(env.visible.get());
    },
    visible: (on: boolean) => sub?.visible(on),
    close: () => sub?.close(),
  };
}

export function mountEmojiTab(el: HTMLElement, env: ViewEnv): () => void {
  const state = loadViewState<Saved>(env.instance);
  const progress = new Map<string, Progress>(); // Bounded by the catalog; emptied on account change.
  let account = env.engine.me();
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const save = (): void => saveViewState(env.instance, state);
  const body = h('div', { class: 'ecat-body' });
  const input = h('input', {
    type: 'search',
    value: state.text ?? '',
    placeholder: t('ecat.find'),
    'aria-label': t('ecat.find'),
    spellcheck: false,
  });
  const tabs = h('div', { class: 'ecat-tabs', role: 'group', 'aria-label': t('ecat.filter') });
  const list = follow(env, () => draw());
  const detail = follow(env, () => draw());
  const lookup = (): boolean => isReference(state.text ?? '');

  const card: CardEnv = {
    env,
    capability: () => emojiSetCapability(env.engine),
    progress: (row) => progress.get(row.address),
    open(row) {
      state.detail = row.address;
      save();
      detail.open(row.address);
      draw();
    },
    toggle(row) {
      const as = env.engine.me();
      const gen = generation;
      const live = (): boolean => gen === generation && env.engine.me() === as;
      const set = (p: Progress): void => void (live() && (progress.set(row.address, p), draw()));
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

  const note = (key: Parameters<typeof t>[0], vars?: Record<string, string>): HTMLElement =>
    h('div', { class: 'fstate muted', role: 'status' }, t(key, vars));
  const drawList = (): Node[] => {
    const { rows, state: s } = list.feed;
    const text = state.text ?? '';
    if (lookup()) {
      if (rows.length) return rows.map((row) => setCard(row, card));
      if (s?.phase === 'failed')
        return [note(/invalid/i.test(s.error ?? '') ? 'ecat.invalid' : 'feed.failed')];
      return [note(settled(s) ? 'ecat.notFound' : 'ecat.looking')];
    }
    const unknown = rows.some((r) => !r.membershipKnown);
    const shown = filterEmojiSets(rows, text).filter((r) => state.filter !== 'saved' || r.saved);
    const out: Node[] = [];
    if (state.filter === 'saved' && unknown) out.push(note('ecat.membership'));
    out.push(...shown.map((row) => setCard(row, card)));
    if (shown.length) return out;
    if (s?.phase === 'failed' && !rows.length) out.push(note('feed.failed'));
    else if (!rows.length) out.push(note(settled(s) ? 'ecat.empty' : 'feed.loading'));
    else if (text.trim()) out.push(note('ecat.noMatch', { text: text.trim() }));
    else out.push(note('ecat.noSaved'));
    return out;
  };
  function draw(): void {
    const open = detail.feed.rows.find((r) => r.address === state.detail);
    const back = (): void => {
      state.detail = undefined;
      save();
      detail.close();
      draw();
    };
    tabs.hidden = lookup() || !!state.detail;
    if (state.detail) {
      replaceChildren(body, open ? setDetail(open, card, back) : null);
      if (!open) body.append(note(settled(detail.feed.state) ? 'ecat.notFound' : 'ecat.looking'));
      return void el.classList.add('is-detail');
    }
    el.classList.remove('is-detail');
    for (const b of tabs.children)
      b.setAttribute('aria-pressed', String(b.id === `ecat-${state.filter ?? 'all'}`));
    replaceChildren(body, ...drawList());
  }
  const choose = (filter: 'all' | 'saved'): void => ((state.filter = filter), save(), draw());
  for (const f of ['all', 'saved'] as const)
    tabs.append(
      h(
        'button',
        { id: `ecat-${f}`, class: 'btn', type: 'button', onclick: () => choose(f) },
        t(`ecat.${f}`),
      ),
    );
  input.addEventListener('input', () => {
    state.text = input.value;
    save();
    clearTimeout(timer);
    // Local search is immediate; a pasted address asks the relays once, after typing stops.
    timer = setTimeout(() => list.open(lookup() ? state.text?.trim() : undefined), 250);
    if (!lookup()) draw();
  });
  const start = (): void => {
    list.open(lookup() ? state.text?.trim() : undefined);
    if (state.detail) detail.open(state.detail);
  };
  el.classList.add('feed', 'ecat');
  el.tabIndex = -1;
  el.replaceChildren(
    h(
      'div',
      { class: 'fslot' },
      h(
        'div',
        { class: 'fbar ecat-bar' },
        input,
        tabs,
        h('p', { class: 'ecat-scope muted' }, t('ecat.scope')),
      ),
    ),
    body,
  );
  start();
  draw();
  const offs = [
    env.engine.accounts.subscribe((a) => {
      if ((a.active ?? '') === account) return draw(); // Capability may have changed.
      account = a.active ?? '';
      generation++;
      progress.clear();
      start();
      draw();
    }),
    env.engine.accountState?.subscribe(draw),
    env.visible.subscribe((on) => (list.visible(on), detail.visible(on))),
  ];
  return () => {
    clearTimeout(timer);
    for (const off of offs) off?.();
    list.close();
    detail.close();
  };
}
