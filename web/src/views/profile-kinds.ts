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
  'relays',
  'zaps',
  'napplets',
] as const;
export type ProfileKind = (typeof PROFILE_KINDS)[number];
const kindOf = (show: string | undefined): ProfileKind =>
  show === 'zaps-sent' ? 'zaps' : (PROFILE_KINDS.find((k) => k === show) ?? 'posts');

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
  const supported = () => (o.env.engine.info.get()?.version ?? 0) >= 29;
  const selected = () => {
    const kind = kindOf(o.state.show);
    return supported() || !['relays', 'zaps', 'napplets'].includes(kind) ? kind : 'posts';
  };
  const chips = h('div', { class: 'profile-zap-chips', role: 'group' });
  const zapChips = (['zaps', 'zaps-sent'] as const).map((show) =>
    h(
      'button',
      {
        class: 'pkind',
        onclick: () => {
          if (o.state.show === show) return;
          o.state.show = show;
          o.save();
          draw();
          o.reopen();
        },
      },
      t(show === 'zaps' ? 'profile.zaps.received' : 'profile.zaps.sent'),
    ),
  );
  chips.append(...zapChips);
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
          if (k === selected()) return;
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
      const active = k === selected();
      if (i >= 8) {
        if (supported()) {
          if (buttons[i]!.parentElement !== bar) bar.append(buttons[i]!);
        } else buttons[i]!.remove();
      }
      buttons[i]!.classList.toggle('on', active);
      buttons[i]!.setAttribute('aria-selected', String(active));
      buttons[i]!.tabIndex = active ? 0 : -1;
    }
    chips.hidden = selected() !== 'zaps'; // absent-by-view: only the Zaps filter has direction choices.
    for (const [i, button] of zapChips.entries()) {
      const active = i === (o.state.show === 'zaps-sent' ? 1 : 0);
      button.classList.toggle('on', active);
      button.setAttribute('aria-pressed', String(active));
    }
  };
  bar.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (!(e.target instanceof HTMLButtonElement)) return;
    const at = buttons.indexOf(e.target);
    if (at < 0) return;
    const last = supported() ? buttons.length - 1 : buttons.length - 4;
    const next =
      e.key === 'ArrowLeft'
        ? (at + last) % (last + 1)
        : e.key === 'ArrowRight'
          ? (at + 1) % (last + 1)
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
  bar.append(...buttons.slice(0, 8));
  draw();
  const off = o.env.engine.info.subscribe(() => {
    const was = bar.contains(buttons.at(-1)!);
    draw();
    if (on === rich(o.env.engine) && was === bar.contains(buttons.at(-1)!)) return;
    on = rich(o.env.engine);
    o.reopen();
  });
  return {
    remember() {
      remember();
      // Outer profile redraws dispose their descendants; the pin view owns these nodes.
      pins.detach();
    },
    seat(header, row) {
      if (!on || !header || row?.kind !== 'profile') {
        bar.remove();
        chips.remove();
        pins.seat(undefined, undefined);
        return;
      }
      if (bar.parentElement !== header) {
        header.append(bar);
        // Profile counts replace their header. Restore its scroll without reselecting the current kind.
        restore = true;
        position();
      }
      if (chips.parentElement !== header) header.append(chips);
      if (selected() === 'posts') pins.seat(header, row);
      else pins.seat(undefined, undefined);
      if (reveal || restore) schedule();
    },
    query: () => ({
      show: selected() === 'zaps' && o.state.show === 'zaps-sent' ? 'zaps-sent' : selected(),
    }),
    dispose() {
      off();
      pins.dispose();
      resized.disconnect();
      bar.removeEventListener('scroll', remember);
      if (frame) cancelAnimationFrame(frame);
    },
  };
}
