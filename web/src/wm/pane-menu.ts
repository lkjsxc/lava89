// What a tile's "…" menu offers: the tab in front's own items, then reopening and closing the tile.
// New tab is first. On wide screens the menu also offers Restore tile while maximized. Narrow screens put both
// zoom controls in the menu. Resetting the layout is in Settings.
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { keyCaps } from '../shared/keys.ts';
import type { PaneNode, Zoom } from './layout.ts';
import type { MenuItem } from './menus.ts';

export type PaneMenuOps = {
  /** Opens New tab in this tile. */
  add(): void;
  readonly grabTab?: MenuItem['grabTab'];
  /** Absent for a lone tile. */
  readonly zoom?: (to?: Zoom) => void;
  readonly narrow: boolean;
  readonly canFold: boolean;
  /** Changes whether this tile's tabs stand in a column. */
  setVertical(on: boolean): void;
  /** The tab in front's own items. */
  readonly own: readonly MenuItem[];
  /** Absent when there is no closed tab to reopen. */
  readonly reopen?: () => void;
  close(): void;
};

export function paneMenu(p: PaneNode, o: PaneMenuOps): MenuItem[] {
  const z = o.zoom;
  const max = p.zoom === 'max';
  const min = p.zoom === 'min';
  return [
    { label: t('tab.new'), key: keyCaps('tabNew')[0], run: o.add, grabTab: o.grabTab },
    ...(z && (max || o.narrow)
      ? [
          max
            ? { label: t('pane.unfill.item'), key: keyCaps('tileRestore')[0], run: () => z() }
            : { label: t('pane.fill.item'), key: keyCaps('tileFill')[0], run: () => z('max') },
        ]
      : []),
    ...(z && o.narrow
      ? [
          min
            ? { label: t('pane.unfold'), run: () => z() }
            : { label: t('pane.fold'), run: () => z('min'), disabled: !o.canFold },
        ]
      : []),
    {
      label: t('pane.tabsColumn'),
      lead: p.vtabs ? h('span', { 'aria-hidden': 'true' }, '✓') : undefined,
      run: () => o.setVertical(!p.vtabs),
    },
    ...o.own,
    {
      label: t('pane.reopen'),
      key: keyCaps('tabReopen')[0],
      run: () => o.reopen?.(),
      disabled: !o.reopen,
    },
    { label: t('pane.close'), run: o.close },
  ];
}
