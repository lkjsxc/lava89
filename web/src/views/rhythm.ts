// Posting rhythm tab (docs/interface-profile.md#p5-posting-rhythm): one person's latest events from the profile
// source, counted by weekday and hour in this device's zone. It says how many were counted and over which days,
// and never presents the window as the person's whole history.
import type { Subscription } from '../engine/client.ts';
import { applyOps } from '../engine/ops.ts';
import type { Row, SubState } from '../engine/protocol.ts';
import { dayOf, localZone } from '../shared/format.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { knownPerson } from '../shared/people.ts';
import { loadViewState, saveViewState } from '../shared/view-state.ts';
import { plainName } from './parts.ts';
import { createRhythmGrid } from './rhythm-grid.ts';
import {
  hourText,
  peaks,
  RHYTHM_KINDS,
  RHYTHM_MOST,
  RHYTHM_SPARSE,
  RHYTHM_STEP,
  type RhythmKind,
  rhythmOf,
} from './rhythm-model.ts';
import type { ViewDef, ViewEnv } from './view-def.ts';

export const rhythmView: ViewDef = {
  id: 'rhythm',
  share: 'public', // names the person; their window is read on the opener's relays
  title: 'view.rhythm',
  hint: 'view.rhythm.hint',
  launch: false,
  mount: (el, env) => mountRhythm(el, env),
};

type State = { pubkey?: string; title?: string; kind?: RhythmKind; size?: number };

export function mountRhythm(el: HTMLElement, env: ViewEnv): () => void {
  const saved = loadViewState<State>(env.instance);
  const pubkey = typeof saved.pubkey === 'string' ? saved.pubkey : '';
  let kind: RhythmKind = RHYTHM_KINDS.find((k) => k === saved.kind) ?? 'posts';
  const sized = (n: unknown): number =>
    typeof n === 'number' && Number.isFinite(n)
      ? Math.min(RHYTHM_MOST, Math.max(RHYTHM_STEP, Math.round(n / RHYTHM_STEP) * RHYTHM_STEP))
      : RHYTHM_STEP;
  let size = sized(saved.size);
  const save = (): void =>
    saveViewState(env.instance, { ...loadViewState<State>(env.instance), kind, size });

  const kinds = RHYTHM_KINDS.map((k) =>
    h(
      'button',
      {
        class: 'pkind',
        type: 'button',
        'data-f': `rhythm-${k}`,
        onclick: () => {
          if (k === kind) return;
          kind = k;
          size = RHYTHM_STEP;
          save();
          open();
        },
      },
      t(`pkind.${k}`),
    ),
  );
  const head = h('div', { class: 'rhythm-head', role: 'status' });
  const grid = createRhythmGrid();
  const basis = h('p', { class: 'rhythm-basis' });
  const older = h(
    'button',
    {
      class: 'btn',
      type: 'button',
      'data-f': 'rhythm-older',
      onclick: () => {
        size = Math.min(RHYTHM_MOST, size + RHYTHM_STEP);
        save();
        ask();
        draw();
      },
    },
    t('rhythm.older'),
  );
  const end = h('p', { class: 'rhythm-end' });
  const foot = h('div', { class: 'rhythm-foot' }, end, older);
  el.classList.add('rhythmv');
  const root = h(
    'div',
    { class: 'rhythm', 'data-f': 'rhythm' },
    h(
      'div',
      { class: 'pkinds rhythm-kinds', role: 'group', 'aria-label': t('rhythm.kinds') },
      ...kinds,
    ),
    head,
    grid.el,
    basis,
    foot,
  );
  el.append(root);

  let sub: Subscription | undefined;
  let rows: Row[] = []; // bound: one window, at most RHYTHM_MOST notes and the header
  let bottom = false;
  let state: SubState | undefined;
  let queued = false;
  let untitled = !saved.title;
  const schedule = (): void => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      draw();
    });
  };
  // One more than `size`: the profile header is the window's first row.
  const ask = (): void => sub?.window('top', 0, size + 1);
  const open = (): void => {
    sub?.close();
    rows = [];
    bottom = false;
    state = undefined;
    draw();
    if (!pubkey) return;
    sub = env.engine.open(
      { source: 'profile', pubkey, account: env.engine.me() || undefined, show: kind },
      {
        rows: (next, _top, atBottom = true) => {
          rows = [...next];
          bottom = atBottom;
          schedule();
        },
        patch: (ops) => {
          rows = applyOps(rows, ops);
          schedule();
        },
        state: (next) => {
          state = next;
          schedule();
        },
      },
      el,
    );
    ask();
    sub.visible(env.visible.get());
  };

  function draw(): void {
    for (const [i, button] of kinds.entries()) {
      button.setAttribute('aria-pressed', String(RHYTHM_KINDS[i] === kind));
      button.classList.toggle('on', RHYTHM_KINDS[i] === kind);
    }
    // Opened from a link, the tab learns whose rhythm it is with the profile.
    if (untitled) {
      const who = rows.find((row) => row.kind === 'profile')?.author ?? knownPerson(pubkey);
      if (who) {
        untitled = false;
        env.setTitle(`${plainName(who)} · ${t('view.rhythm')}`);
      }
    }
    const r = rhythmOf(rows, pubkey, localZone());
    const listed = rows.filter((row) => row.kind !== 'profile').length;
    const full = listed >= size;
    const settled = !pubkey || (bottom && !!state && state.phase !== 'cache');
    // For checks: the window holds all it will until the reader widens it.
    root.dataset.settled = String(settled || full);
    // A peak is named only when one or two places share the top; more ties name nothing.
    const hours = peaks(r.hours);
    const days = peaks(r.days);
    const longDays = t('rhythm.daysLong').split(' ');
    const two = ([a = '', b]: string[]): string => (b ? t('rhythm.two', { a, b }) : a);
    const pair = (label: string, value: string): HTMLElement =>
      h('span', null, label, ' ', h('b', null, value));
    head.replaceChildren();
    if (r.total >= RHYTHM_SPARSE) {
      if (hours.length <= 2)
        head.append(
          pair(t('rhythm.peakHour'), two(hours.map((x) => `${hourText(x)}–${hourText(x + 1)}`))),
        );
      if (days.length <= 2)
        head.append(pair(t('rhythm.peakDay'), two(days.map((x) => longDays[x] ?? ''))));
      if (!head.childElementCount) head.textContent = t('rhythm.even');
    } else
      head.textContent =
        state?.phase === 'failed' && !r.total
          ? t('feed.failed')
          : !settled && !full
            ? t('feed.loading')
            : r.total
              ? t('rhythm.sparse')
              : t('rhythm.empty');
    head.classList.toggle('muted', !head.childElementCount);
    const summary = head.childElementCount
      ? [...head.children].map((x) => x.textContent).join('. ')
      : (head.textContent ?? '');
    grid.draw(r, t('rhythm.grid', { summary }));
    basis.textContent =
      r.total && r.oldest !== undefined && r.newest !== undefined
        ? t(`rhythm.basis.${kind}`, {
            count: r.total,
            from: dayOf(r.oldest),
            to: dayOf(r.newest),
            zone: localZone(),
          })
        : '';
    older.hidden = !full || size >= RHYTHM_MOST; // absent-by-state: only a full window can be widened
    end.textContent = !r.total
      ? ''
      : full
        ? size >= RHYTHM_MOST
          ? t('rhythm.limit', { count: RHYTHM_MOST })
          : ''
        : settled
          ? t('rhythm.end')
          : t('rhythm.reading');
  }

  const off = env.visible.subscribe((on) => sub?.visible(on));
  open();
  return () => {
    off();
    sub?.close();
  };
}
