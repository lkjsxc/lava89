import { h } from '../shared/h.ts';
import { composing, pressed } from '../shared/keys.ts';
import {
  type HintTarget,
  hintClicks,
  hintDisabled,
  hintField,
  hintTargets,
} from './link-hint-targets.ts';
import { currentPopover, POPOVER_CLOSED } from './menus.ts';

const LETTERS = 'sadfjklewcmpgh';
// Save leading F for last so the toggle rarely competes with a label. The other F chord still enters the letter.
const LEADING = 'sadjklewcmpghf';
const PILL_HEIGHT = 16;
const GAP = 2;
const CANCEL = ['pointerdown', 'click', 'wheel', 'scroll', 'resize', 'blur'] as const;

function labelAt(index: number, length: number): string {
  const block = LETTERS.length ** (length - 1);
  let label = LEADING.charAt(Math.floor(index / block));
  for (let place = length - 2; place >= 0; place--)
    label += LETTERS.charAt(Math.floor(index / LETTERS.length ** place) % LETTERS.length);
  return label;
}

function draw(targets: readonly HintTarget[]) {
  const length = targets.length <= 14 ? 1 : targets.length <= 196 ? 2 : 3;
  const measure = h('canvas').getContext('2d');
  if (measure) measure.font = `650 11px ${getComputedStyle(document.body).fontFamily}`;
  const placed: { x: number; y: number; width: number }[] = [];
  return targets.slice(0, LETTERS.length ** length).map(({ el, box, limit }, i) => {
    const label = labelAt(i, length);
    const text = label.toUpperCase();
    const width = Math.ceil((measure?.measureText(text).width ?? length * 9) + length * 0.66 + 8);
    const edge = Math.max(limit.left, limit.right - width);
    let x = Math.max(limit.left, Math.min(edge, box.left - GAP));
    const y = Math.max(limit.top, Math.min(limit.bottom - PILL_HEIGHT, box.top - GAP));
    for (const p of placed) {
      if (Math.abs(y - p.y) < PILL_HEIGHT && x < p.x + p.width && p.x < x + width)
        x = Math.max(x, Math.min(edge, p.x + p.width + GAP));
    }
    placed.push({ x, y, width });
    const typed = h('span');
    const rest = document.createTextNode(text);
    const pill = h('span', { class: 'link-hint', style: `left:${x}px;top:${y}px` }, typed, rest);
    return { el, label, text, typed, rest, pill };
  });
}

function activate(el: HTMLElement, beside: boolean): void {
  if (hintDisabled(el)) return;
  const field = hintField(el);
  if (field || el.tabIndex >= 0) el.focus({ preventScroll: true });
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches)
    el.animate({ backgroundColor: ['var(--wash)', 'var(--wash)'] }, 160);
  if (field) return;
  const click = hintClicks.get(el);
  if (click) el.addEventListener('click', click, { once: true });
  try {
    if (beside && !click)
      el.dispatchEvent(
        new MouseEvent('click', {
          bubbles: true,
          cancelable: true,
          composed: true,
          shiftKey: true,
        }),
      );
    else el.click();
  } finally {
    if (click) el.removeEventListener('click', click);
  }
}

export function createLinkHints(bar: HTMLElement, workspace: HTMLElement, overlay: HTMLElement) {
  let active: { key(e: KeyboardEvent): boolean; close(): void } | undefined;
  const close = (): void => active?.close();
  const layerRoot = (): HTMLElement | null =>
    Array.from(document.querySelectorAll<HTMLElement>('dialog[open]')).at(-1) ??
    currentPopover() ??
    overlay.parentElement?.parentElement?.querySelector<HTMLElement>('.post-layer') ??
    null;
  const consume = (e: KeyboardEvent): true => {
    e.preventDefault();
    e.stopImmediatePropagation();
    return true;
  };
  return {
    close,
    key(e: KeyboardEvent): boolean {
      if (e.defaultPrevented || composing(e)) return false;
      if (active) return active.key(e);
      const beside = pressed(e, 'hintsBeside');
      if (!beside && !pressed(e, 'hints')) return false;
      const from = e.target;
      if (from instanceof HTMLElement && hintField(from)) return false;
      // An open viewer owns its keys, including when focus has temporarily left its controls.
      if (workspace.querySelector('.body > .view[data-kind="media"]')) return false;
      const top = layerRoot();
      const roots = top ? [top] : [bar, ...workspace.querySelectorAll<HTMLElement>('.pane')];
      const labels = draw(hintTargets(roots));
      if (!labels.length) return consume(e);
      const layer = h(
        'div',
        { class: 'link-hints', 'aria-hidden': 'true' },
        labels.map((it) => it.pill),
      );
      // The native modal top layer and the phone composer each sit above the regular menu/toast host.
      (top?.matches('dialog, .post-layer') ||
      (top && document.documentElement.classList.contains('post-open'))
        ? top
        : overlay
      ).append(layer);
      let prefix = '';
      const port = window.visualViewport;
      const repaint = (): void => {
        for (const { label, text, typed, rest, pill } of labels) {
          pill.hidden = !label.startsWith(prefix);
          if (pill.hidden) continue;
          typed.textContent = text.slice(0, prefix.length);
          rest.data = text.slice(prefix.length);
        }
      };
      active = {
        close() {
          active = undefined;
          layer.remove();
          for (const type of CANCEL) window.removeEventListener(type, close, true);
          port?.removeEventListener('resize', close);
          port?.removeEventListener('scroll', close);
          top?.removeEventListener('close', close);
          top?.removeEventListener(POPOVER_CLOSED, close);
        },
        key(next) {
          if (!layer.isConnected || top !== layerRoot()) {
            close();
            return false;
          }
          if (next.ctrlKey || next.metaKey || next.altKey || next.key === 'Tab') {
            close();
            return false;
          }
          if (next.repeat)
            return next.key.length === 1 || next.key === 'Backspace' ? consume(next) : false;
          if (
            next.key === 'Escape' ||
            (!prefix && pressed(next, beside ? 'hintsBeside' : 'hints'))
          ) {
            close();
            return consume(next);
          }
          if (next.key === 'Backspace') {
            if (prefix) {
              prefix = prefix.slice(0, -1);
              repaint();
            } else close();
            return consume(next);
          }
          if (next.key.length !== 1) return false;
          const typed = prefix + next.key.toLowerCase();
          const match = labels.find(({ label }) => label.startsWith(typed));
          if (match?.label === typed) {
            close();
            activate(match.el, beside);
          } else if (match) {
            prefix = typed;
            repaint();
          }
          return consume(next);
        },
      };
      for (const type of CANCEL)
        window.addEventListener(type, close, { capture: true, passive: true });
      port?.addEventListener('resize', close, { passive: true });
      port?.addEventListener('scroll', close, { passive: true });
      top?.addEventListener('close', close);
      top?.addEventListener(POPOVER_CLOSED, close);
      return consume(e);
    },
  };
}
