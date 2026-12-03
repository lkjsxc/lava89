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
  const bar = h('div', { class: 'pkinds profile-kinds', role: 'tablist' });
  let on = rich(o.env.engine);
  let top = 0;
  let reveal = true;
  let restore = false;
  let frame = 0;
  // A 12px fade marks only a vertical edge with hidden rows beyond it.
  const fade = (): void => {
    const above = bar.scrollTop > 1;
    const below = bar.scrollHeight - bar.clientHeight - bar.scrollTop > 1;
    if (above && below) bar.dataset.fade = 'both';
    else if (above) bar.dataset.fade = 'top';
    else if (below) bar.dataset.fade = 'bottom';
    else delete bar.dataset.fade;
  };
  // Reveal within this bar only; scrollIntoView would also move the profile feed.
  const revealButton = (button: HTMLElement): void => {
    const box = bar.getBoundingClientRect();
    const item = button.getBoundingClientRect();
    if (item.top < box.top) bar.scrollTop += item.top - box.top;
    else if (item.bottom > box.top + bar.clientHeight)
      bar.scrollTop += item.bottom - box.top - bar.clientHeight;
    fade();
  };
  const position = (): void => {
    if ((!reveal && !restore) || !bar.isConnected || !bar.clientHeight) return;
    const selected = bar.querySelector<HTMLElement>('.pkind.on');
    if (!selected) return;
    if (reveal) revealButton(selected);
    else bar.scrollTop = top;
    top = bar.scrollTop;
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
  const remember = (): void => {
    if (!reveal && !restore && bar.isConnected && bar.clientHeight) top = bar.scrollTop;
    fade();
  };
  bar.addEventListener('scroll', remember);
  // A detached or hidden first seating keeps its reveal intent until it has a measurable height.
  const resized = new ResizeObserver(() => {
    if (bar.clientHeight) position();
    else restore = true;
    fade();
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
      buttons[i]!.tabIndex = selected ? 0 : -1;
    }
  };
  bar.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (!(e.target instanceof HTMLButtonElement)) return;
    const at = buttons.indexOf(e.target);
    if (at < 0) return;
    const last = buttons.length - 1;
    const next =
      e.key === 'ArrowLeft'
        ? (at + last) % buttons.length
        : e.key === 'ArrowRight'
          ? (at + 1) % buttons.length
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? last
              : -1;
    if (next < 0) return;
    e.preventDefault();
    e.stopPropagation();
    for (const [i, button] of buttons.entries()) button.tabIndex = i === next ? 0 : -1;
    const button = buttons[next]!;
    button.focus({ preventScroll: true });
    revealButton(button);
  });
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
