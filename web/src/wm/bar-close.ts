// The bar's ×, in the row of the commands button and Post (owner Post 442519): it closes the tab in front of the tile
// in use, at every width, and never moves. On a phone it is the only one (tab-controls.css); wider, each tab keeps its
// own for the tabs behind. Its name says which tab it closes.
import { filled, type LayoutNode, type PaneNode, panes } from 'lava89-tiles';
import { t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { kindOf } from '../views/registry.ts';
import { NEW_TAB } from './launcher.ts';
import { closeButton } from './strip.ts';

/** The tile whose tab the bar's × closes: the one that fills the workspace, else the one in use, else (that one is
 * folded) the only open one. None when closing would do nothing a reader could see: a folded tile shows no content,
 * and a lone New tab would only come back. */
export function closingTile(root: LayoutNode, cur: PaneNode | undefined): PaneNode | undefined {
  const open = panes(root).filter((p) => p.zoom !== 'min');
  const p =
    filled(root) ?? open.find((x) => x.id === cur?.id) ?? (open.length === 1 ? open[0] : undefined);
  const blank = panes(root).length === 1 && p?.tabs.length === 1 && kindOf(p.active) === NEW_TAB;
  return blank ? undefined : p;
}

export type BarClose = {
  readonly el: HTMLElement;
  /** What a press closes from now on; nothing leaves the button in place, switched off. */
  show(tab: string | undefined, title?: string, close?: (tab: string) => void): void;
};

export function createBarClose(clicks: () => number): BarClose {
  let tab: string | undefined;
  let run: ((tab: string) => void) | undefined;
  let name = '';
  const label = (): string => (name ? t('tab.closeNamed', { title: name }) : t('tab.close'));
  const x = closeButton(clicks, () => tab && run?.(tab), 'icon x bar-x', label);
  x.el.replaceChildren(icon('close'));
  // The keyboard stays where it was: a Space after a press must not close the next tab too.
  x.el.addEventListener('mousedown', (e) => e.preventDefault());
  return {
    el: x.el,
    show(next, title = '', close) {
      run = close;
      name = title;
      // Presses counted for one tab never close another.
      if (next !== tab) x.reset();
      else x.draw();
      tab = next;
      (x.el as HTMLButtonElement).disabled = !tab;
    },
  };
}

export function aimClose(
  x: BarClose,
  tile: PaneNode | undefined,
  title: (tab: string) => string,
  close: (tab: string) => void,
): void {
  x.show(tile?.active, tile && title(tile.active), close);
}
