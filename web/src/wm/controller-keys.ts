import {
  beside,
  filled,
  type LayoutNode,
  moveView,
  type PaneNode,
  step,
  type Zoom,
} from 'lava89-tiles';
import { kindOf } from '../views/registry.ts';
import { mountWmKeys } from './wm-keys.ts';

export function mountControllerKeys(o: {
  root(): LayoutNode;
  current(): PaneNode | undefined;
  set(root: LayoutNode): void;
  show(tab: string): void;
  newTab(): void;
  zoom(pane: PaneNode, zoom?: Zoom): void;
  close(tab: string): void;
  reopen(): void;
  open(from: string): (kind: string, state?: object) => void;
  compose(): void;
  search(): void;
  host: HTMLElement;
  jjEnabled(): boolean;
}): () => void {
  const neighbor = (dir: number): PaneNode | undefined => beside(o.root(), o.current()?.id, dir);
  return mountWmKeys(
    {
      tab(dir) {
        const p = o.current();
        const next = p && step(p.tabs, p.tabs.indexOf(p.active), dir);
        if (next) o.show(next);
      },
      tile(dir) {
        const next = neighbor(dir);
        if (next) o.show(next.active);
      },
      send() {
        const p = o.current();
        const to = neighbor(1);
        if (!p || !to || to.id === p.id) return;
        const tab = p.active;
        o.set(moveView(o.root(), tab, to.id, 'center', to.tabs.length));
        o.show(tab);
      },
      newTab: o.newTab,
      fill() {
        const p = o.current();
        if (p) o.zoom(p, p.zoom === 'max' ? undefined : 'max');
      },
      restore() {
        const p = filled(o.root());
        return p ? (o.zoom(p), true) : false;
      },
      close() {
        const tab = o.current()?.active;
        if (tab) o.close(tab);
      },
      reopen: o.reopen,
      go(kind, state) {
        const p = o.current();
        const there = p?.tabs.find((x) => kindOf(x) === kind);
        if (there) o.show(there);
        else if (p) {
          o.open(p.active)(kind, state);
          o.show(o.current()?.active ?? '');
        }
      },
      compose: o.compose,
      search: o.search,
    },
    o.host,
    o.jjEnabled,
  );
}
