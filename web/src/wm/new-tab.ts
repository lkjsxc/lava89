import { t } from '../shared/i18n.ts';
import { kindOf } from '../views/registry.ts';
import { NEW_TAB } from './launcher.ts';
import { addView, front, type LayoutNode, moveView, type PaneNode, panes } from './layout.ts';
import type { createTabDrag } from './tab-drag.ts';

export function createNewTab(
  drag: ReturnType<typeof createTabDrag>,
  o: {
    root(): LayoutNode;
    current(): PaneNode | undefined;
    fresh(): string;
    set(root: LayoutNode): void;
    focus(tab: string): void;
    show(tab: string): void;
  },
) {
  return {
    open(p = o.current()): void {
      const root = o.root();
      const live = panes(root).find((pane) => pane.id === p?.id);
      if (!live) return;
      const existing = live.tabs.find((tab) => kindOf(tab) === NEW_TAB);
      const tab = existing ?? o.fresh();
      o.set(existing ? front(root, tab) : addView(root, live.id, tab, 'center'));
      o.focus(tab);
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
