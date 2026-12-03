import * as L from './layout.ts';

/** The pane last pressed, focused or opened into, marked `cur` in the rendered tiles. */
export function createTouch(
  root: () => L.LayoutNode,
  host: HTMLElement,
  panes: () => Map<string, HTMLElement> | undefined,
  changed: () => void,
) {
  let id = '';
  const set = (next: string): void => {
    if (next === id) return;
    id = next;
    changed();
  };
  const mark = (to: string): void => {
    const all = L.panes(root());
    id = all.some((x) => x.id === to) ? to : (all[0]?.id ?? '');
    for (const [pid, el] of panes() ?? []) el.classList.toggle('cur', pid === id);
    changed();
  };
  const press = (e: Event): void =>
    mark((e.target as Element).closest?.('.pane')?.getAttribute('data-pane') ?? id);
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
