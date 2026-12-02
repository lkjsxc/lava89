// A profile's event choices scroll with its header. The saved query is sent on the first open;
// the controls appear when the engine reports readiness.
import type { Query, Row } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { rich } from './can.ts';
import type { Keeper } from './feed-place.ts';
import { mountProfilePins } from './profile-pins.ts';
import type { ViewEnv } from './registry.ts';

export const PROFILE_KINDS = [
  'posts',
  'replies',
  'reposts',
  'reactions',
  'media',
  'articles',
  'lists',
  'all',
] as const;
export type ProfileKind = (typeof PROFILE_KINDS)[number];
const kindOf = (show: string | undefined): ProfileKind =>
  PROFILE_KINDS.find((k) => k === show) ?? 'posts';

export function mountProfileKinds(o: {
  env: ViewEnv;
  keeper: Keeper;
  state: { show?: string };
  save(): void;
  reopen(): void;
}): {
  remember(): void;
  seat(header: HTMLElement | undefined, row: Row | undefined): void;
  query(): Partial<Query>;
  dispose(): void;
} {
  const pins = mountProfilePins(o.env, o.keeper);
  const bar = h('div', { class: 'pkinds', role: 'tablist' });
  let on = rich(o.env.engine);
  let left = 0;
  let reveal = true;
  let restore = false;
  let frame = 0;
  const position = (): void => {
    if ((!reveal && !restore) || !bar.isConnected || !bar.clientWidth) return;
    const selected = bar.querySelector<HTMLElement>('.pkind.on');
    if (!selected) return;
    if (reveal) {
      const x =
        selected.getBoundingClientRect().left - bar.getBoundingClientRect().left + bar.scrollLeft;
      if (x < bar.scrollLeft || x + selected.offsetWidth > bar.scrollLeft + bar.clientWidth)
        bar.scrollLeft = Math.max(0, x - (bar.clientWidth - selected.offsetWidth) / 2);
    } else bar.scrollLeft = left;
    left = bar.scrollLeft;
    reveal = restore = false;
    fade();
  };
  const schedule = (): void => {
    if (!frame)
      frame = requestAnimationFrame(() => {
        frame = 0;
        position();
      });
  };
  // Only an edge with more behind it fades: none when the row fits or sits at that end (owner, 2026-12-03).
  const fade = (): void => {
    const more = bar.scrollWidth - bar.clientWidth;
    const start = bar.scrollLeft > 1;
    const end = more > 1 && bar.scrollLeft < more - 1;
    if (start && end) bar.dataset.fade = 'both';
    else if (start) bar.dataset.fade = 'start';
    else if (end) bar.dataset.fade = 'end';
    else delete bar.dataset.fade;
  };
  const remember = (): void => {
    if (!reveal && !restore && bar.isConnected && bar.clientWidth) left = bar.scrollLeft;
    fade();
  };
  bar.addEventListener('scroll', remember);
  // A detached or hidden first seating keeps its reveal intent until it has a measurable width.
  const resized = new ResizeObserver(() => {
    fade();
    if (bar.clientWidth) position();
    else restore = true;
  });
  resized.observe(bar);
  const buttons = PROFILE_KINDS.map((k) =>
    h(
      'button',
      {
        class: 'pkind',
        role: 'tab',
        onclick: (e) => {
          e.stopPropagation();
          if (k === kindOf(o.state.show)) return;
          o.state.show = k;
          reveal = true;
          o.save();
          draw();
          o.reopen();
          schedule();
        },
      },
      t(`pkind.${k}`),
    ),
  );
  const draw = (): void => {
    for (const [i, k] of PROFILE_KINDS.entries()) {
      const selected = k === kindOf(o.state.show);
      buttons[i]!.classList.toggle('on', selected);
      buttons[i]!.setAttribute('aria-selected', String(selected));
    }
  };
  bar.append(...buttons);
  draw();
  const off = o.env.engine.info.subscribe(() => {
    if (on === rich(o.env.engine)) return;
    on = !on;
    o.reopen();
  });
  return {
    remember() {
      remember();
      // Outer profile redraws dispose their descendants; the pin view owns these nodes.
      pins.detach();
    },
    seat(header, row) {
      if (!on || !header || row?.kind !== 'profile') return void bar.remove();
      if (bar.parentElement !== header) {
        header.append(bar);
        // Profile counts replace their header. Restore its scroll without reselecting the current kind.
        restore = true;
        position();
        fade();
      }
      pins.seat(header, row);
      if (reveal || restore) schedule();
    },
    query: () => ({ show: kindOf(o.state.show) }),
    dispose() {
      off();
      pins.dispose();
      resized.disconnect();
      bar.removeEventListener('scroll', remember);
      if (frame) cancelAnimationFrame(frame);
    },
  };
}
