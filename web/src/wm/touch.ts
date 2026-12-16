import * as L from 'lava89-tiles';
import { isBlankStripPress } from './strip.ts';

/** The pane last pressed, focused or opened into, marked `cur` in the rendered tiles. */
export function createTouch(
  root: () => L.LayoutNode,
  host: HTMLElement,
  panes: () => Map<string, HTMLElement> | undefined,
  changed: () => void,
  initial = '',
  save?: (id: string) => void,
) {
  let id = initial;
  const set = (next: string, notify = true): void => {
    if (next === id) return;
    id = next;
    save?.(id);
    if (notify) changed();
  };
  const mark = (to: string): void => {
    const all = L.panes(root());
    set(all.some((x) => x.id === to) ? to : (all[0]?.id ?? ''), false);
    for (const [pid, el] of panes() ?? []) el.classList.toggle('cur', pid === id);
    changed();
  };
  const press = (e: Event): void => {
    if (e instanceof PointerEvent && isBlankStripPress(e)) return;
    mark((e.target as Element).closest?.('.pane')?.getAttribute('data-pane') ?? id);
  };
  host.addEventListener('pointerdown', press, true);
  host.addEventListener('focusin', press);
  return {
    id: () => id,
    set,
    mark,
    dispose() {
      host.removeEventListener('pointerdown', press, true);
      host.removeEventListener('focusin', press);
    },
  };
}
