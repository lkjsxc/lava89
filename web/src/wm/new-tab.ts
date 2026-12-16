import { addView, front, type LayoutNode, moveView, type PaneNode, panes } from 'lava89-tiles';
import { t } from '../shared/i18n.ts';
import { kindOf } from '../views/registry.ts';
import { NEW_TAB } from './launcher.ts';
import type { createTabDrag } from './tab-drag.ts';

export function createNewTab(
  drag: ReturnType<typeof createTabDrag>,
  o: {
    root(): LayoutNode;
    current(): PaneNode | undefined;
    fresh(): string;
    set(root: LayoutNode): void;
    focus(tab: string, byKey?: boolean): void;
    show(tab: string): void;
  },
) {
  return {
    open(p = o.current(), byKey = false): void {
      const root = o.root();
      const live = panes(root).find((pane) => pane.id === p?.id);
      if (!live) return;
      const existing = live.tabs.find((tab) => kindOf(tab) === NEW_TAB);
      const tab = existing ?? o.fresh();
      const next = existing ? front(root, tab) : addView(root, live.id, tab, 'center');
      if (next !== root) o.set(next);
      o.focus(tab, byKey);
    },
    grab(e: PointerEvent, onClick: () => void, onDrag?: () => void): void {
      drag.start(e, t('tab.new'), {
        onClick,
        onDrag,
        onDrop(paneId, zone, index) {
          const tab = o.fresh();
          o.set(moveView(o.root(), tab, paneId, zone, index));
          o.show(tab);
        },
      });
    },
  };
}
