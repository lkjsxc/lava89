// The Trending tab (docs/design.md#trending-tab): hashtags, terms and most-reacted notes among the posts this device
// kept from the reader's relays. The engine counts; this draws one snapshot. A count runs only while the tab is in
// front for a committed account, and the watch is closed on hide, unmount, account change or a new choice; nothing
// refreshes by itself, so "Count again" is the one way to a newer count.
import type { TrendingQuery } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import { loadViewState, saveViewState } from '../shared/view-state.ts';
import { hubHeader, hubTab } from './hub.ts';
import type { ViewEnv } from './registry.ts';
import { createAuthors, LINE, nextPhase, type Phase } from './trending-model.ts';
import {
  basisText,
  coverageText,
  missedText,
  noteSection,
  reasonsText,
  type Section,
  spanText,
  termSection,
} from './trending-parts.ts';

const WINDOWS = ['h1', 'h6', 'h24'] as const;
const COHORTS = ['all', 'follows'] as const;
export type TrendingSaved = {
  window?: TrendingQuery['window'];
  cohort?: TrendingQuery['cohort'];
  open?: Section[];
};
export function mountTrending(el: HTMLElement, env: ViewEnv): () => void {
  const saved = loadViewState<TrendingSaved>(env.instance);
  const state = {
    window: WINDOWS.find((w) => w === saved.window) ?? 'h6',
    cohort: COHORTS.find((c) => c === saved.cohort) ?? 'all',
    open: new Set<Section>((saved.open ?? []).filter((s) => typeof s === 'string')),
  };
  const save = (): void =>
    saveViewState(env.instance, {
      ...loadViewState(env.instance),
      window: state.window,
      cohort: state.cohort,
      open: [...state.open],
    });
  let phase: Phase = { kind: 'idle' };
  let handle: (() => void) | undefined;
  let run = 0;
  let account = '';

  const cohortTabs = COHORTS.map((id) =>
    hubTab(id, `trend.${id}` as Key, () => choose({ cohort: id })),
  );
  const windowButtons = WINDOWS.map((id) =>
    h(
      'button',
      {
        class: 'btn trend-span',
        type: 'button',
        'data-window': id,
        onclick: () => choose({ window: id }),
      },
      t(`trend.${id}` as Key),
    ),
  );
  const again = h(
    'button',
    { class: 'btn trend-again', type: 'button', 'data-f': 'focus', onclick: () => start() },
    t('trend.again'),
  );
  const basis = h('p', { class: 'trend-basis faint' });
  const line = h('p', { class: 'trend-status muted', role: 'status' });
  const action = h('span', { class: 'trend-action' });
  const partial = h('p', { class: 'trend-partial muted' });
  const missed = h('p', { class: 'trend-missed faint' });
  const body = h('div', { class: 'trend-body' });
  const head = h(
    'div',
    { class: 'trend-top' },
    hubHeader(
      'trend.cohort',
      cohortTabs,
      h(
        'div',
        { class: 'trend-spans', role: 'group', 'aria-label': t('trend.window') },
        windowButtons,
      ),
      again,
    ),
    basis,
    h('div', { class: 'trend-line' }, line, action),
    partial,
    missed,
  );
  const authors = createAuthors(env, el, () => drawNotes());
  el.classList.add('trendv');
  el.replaceChildren(head, body);

  const toggle = (s: Section): void => {
    if (!state.open.delete(s)) state.open.add(s);
    save();
    drawBody();
    body.querySelector<HTMLElement>(`[data-trend-more="${s}"]`)?.focus({ preventScroll: true });
  };
  const notes = (p: Phase & { kind: 'shown' }): HTMLElement =>
    noteSection(p.result.notes, state.open.has('notes'), toggle, env, authors.of);
  function drawNotes(): void {
    if (phase.kind !== 'shown') return;
    const old = body.querySelector('[data-trend="notes"]');
    if (!old) return;
    // Faces arriving must not take the keyboard off the row it is on.
    const rows = [...old.querySelectorAll('.trend-row')];
    const at = rows.findIndex((row) => row === document.activeElement);
    const next = notes(phase);
    old.replaceWith(next);
    if (at >= 0)
      next.querySelectorAll<HTMLElement>('.trend-row')[at]?.focus({ preventScroll: true });
  }
  function drawBody(): void {
    if (phase.kind !== 'shown') return void body.replaceChildren();
    const { result, coverage } = phase;
    // An empty sample is told once, above, rather than as three empty sections.
    if (coverage.admittedNotes === 0) return void body.replaceChildren();
    body.replaceChildren(
      termSection('hashtags', result.hashtags, state.open.has('hashtags'), toggle, env),
      termSection('terms', result.terms, state.open.has('terms'), toggle, env),
      notes(phase),
    );
  }
  function button(label: Key, run: () => void): HTMLButtonElement {
    return h('button', { class: 'lnk', type: 'button', onclick: run }, t(label));
  }
  function drawHead(): void {
    for (const tab of cohortTabs) {
      const on = tab.dataset.section === state.cohort;
      tab.classList.toggle('on', on);
      tab.setAttribute('aria-selected', String(on));
    }
    for (const b of windowButtons)
      b.setAttribute('aria-pressed', String(b.dataset.window === state.window));
    const signedIn = phase.kind !== 'out';
    for (const control of [...cohortTabs, ...windowButtons, again]) control.disabled = !signedIn;
    basis.textContent = basisText(state);
    let text = LINE[phase.kind] ? t(LINE[phase.kind] as Key) : '';
    let act: HTMLElement | null = null;
    let gaps = '';
    let part = '';
    if (phase.kind === 'out')
      act = button('trend.signIn', () => (env.go ? env.go('account') : env.open('account')));
    else if (phase.kind === 'failed') {
      text = t(`trend.failed.${phase.code}` as Key);
      if (phase.code === 'accountUnavailable')
        act = button('trend.editRelays', () => env.open('settings', { at: 'set.relayList' }));
    } else if (phase.kind === 'stopped')
      text = t('trend.stopped', { reasons: reasonsText(phase.reasons) });
    else if (phase.kind === 'shown') {
      const { coverage, outcome, asOfS } = phase;
      // An empty sample says so first; what it rests on (relays answering, follows) still follows, quieter.
      const empty = coverage.admittedNotes === 0;
      text = empty
        ? t('trend.empty', { span: spanText(state.window) })
        : coverageText(coverage, asOfS);
      if (outcome.kind === 'partial')
        part = t('trend.partial', { reasons: reasonsText(outcome.reasons) });
      gaps = [empty ? coverageText(coverage, asOfS) : '', missedText(coverage)]
        .filter(Boolean)
        .join(' · ');
    }
    line.textContent = text;
    partial.textContent = part;
    missed.textContent = gaps;
    action.replaceChildren(...(act ? [act] : []));
  }
  const draw = (): void => {
    drawHead();
    drawBody();
  };

  const committed = (): boolean => env.engine.accountState?.get().phase !== 'loading';
  function stop(next: Phase = { kind: 'idle' }): void {
    run++;
    handle?.();
    handle = undefined;
    authors.close();
    phase = next;
  }
  function start(): void {
    const me = env.engine.me();
    account = me;
    if (!me) return void (stop({ kind: 'out' }), draw());
    if (!committed()) return void (stop(), draw());
    const api = env.engine.trending;
    if (!api) return void (stop({ kind: 'failed', code: 'unsupported' }), draw());
    stop({ kind: 'counting' });
    const mine = run;
    draw();
    handle = api.watch({ window: state.window, cohort: state.cohort, mode: 'cacheOnly' }, (m) => {
      if (mine !== run) return;
      phase = nextPhase(phase, m);
      if (phase.kind === 'shown') authors.want(phase.result.notes.map((n) => n.author));
      else authors.close();
      draw();
    });
  }
  function choose(next: Partial<Pick<typeof state, 'window' | 'cohort'>>): void {
    if (
      (next.window ?? state.window) === state.window &&
      (next.cohort ?? state.cohort) === state.cohort
    )
      return;
    Object.assign(state, next);
    save();
    if (env.visible.get()) start();
    else draw();
  }
  const show = (): void => {
    if (env.visible.get()) start();
    else stop(), draw();
  };
  const offVisible = env.visible.subscribe(show);
  const offAccounts = env.engine.accounts.subscribe(() => {
    if (env.engine.me() !== account) show();
  });
  const offPhase = env.engine.accountState?.subscribe(() => {
    if (phase.kind === 'idle' && env.visible.get()) start();
  });
  show();
  return () => {
    offVisible();
    offAccounts();
    offPhase?.();
    stop();
  };
}
