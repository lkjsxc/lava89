import { type LayoutNode, type PaneNode, paneOfView, views } from 'lava89-tiles';
import { POSTED, postAttempt } from '../views/posted.ts';
import { kindOf } from '../views/registry.ts';
import type { Host } from './host.ts';
import { narrowNow } from './narrow.ts';
import { createPostLayer } from './post-layer.ts';
import { goCompose, type TabFinder } from './tab-search.ts';

/** A phone return belongs to one visit opened with the Post button or key. */
export function createComposeNavigation(
  host: Host,
  p: {
    root(): LayoutNode;
    cur(): PaneNode | undefined;
    view(tab: string): HTMLElement | undefined;
    layerClosed(): void;
    back(tab: string): void;
  },
) {
  let visit:
    | {
        tab: string;
        pane: string;
        el: HTMLElement;
        attempt: object | undefined;
        origin: string;
        originPane: string;
        currentPane: string;
        folded: boolean;
      }
    | undefined;
  const layer = createPostLayer(host.app, p.view, (posted) => {
    if (!posted && visit?.folded) visit = undefined;
    p.layerClosed();
  });
  const press = (tab: string): boolean => {
    if (kindOf(tab) !== 'compose') return false;
    const wasOpen = layer.isOpen();
    if (!layer.press(tab, paneOfView(p.root(), tab)?.zoom === 'min')) return false;
    if (!wasOpen && layer.isOpen()) visit = undefined;
    return true;
  };
  const check = (): void => {
    if (!visit) return;
    const composer = paneOfView(p.root(), visit.tab);
    if (
      !narrowNow() ||
      composer?.id !== visit.pane ||
      composer.active !== visit.tab ||
      paneOfView(p.root(), visit.origin)?.id !== visit.originPane ||
      p.cur()?.id !== visit.currentPane ||
      (!visit.folded && !host.root.contains(visit.el))
    )
      visit = undefined;
  };
  const posted = (event: Event): void => {
    check();
    if (!visit || event.target !== visit.el) return;
    const { el, origin, attempt, folded } = visit;
    // The folded layer closes on its own before the event reaches the app.
    if (folded) visit = undefined;
    if (!(event instanceof CustomEvent) || !event.detail || event.detail === attempt) return;
    visit = undefined;
    el.querySelector('textarea')?.blur();
    p.back(origin);
  };
  host.app.addEventListener(POSTED, posted);
  return {
    press,
    check,
    compose(finder: TabFinder, fresh: boolean): void {
      if (layer.isOpen()) return;
      const from = p.cur();
      const folded = views(p.root()).find(press);
      if (!folded) goCompose(finder, fresh);
      const current = p.cur();
      const tab = folded ?? current?.active;
      if (!narrowNow() || !from || kindOf(from.active) === 'compose' || !current || !tab) return;
      const composer = paneOfView(p.root(), tab);
      if (kindOf(tab) !== 'compose' || composer?.active !== tab) return;
      const el = p.view(tab);
      if (!el) return;
      visit = {
        tab,
        pane: composer.id,
        el,
        attempt: postAttempt(el),
        origin: from.active,
        originPane: from.id,
        currentPane: current.id,
        folded: Boolean(folded),
      };
    },
    dispose(): void {
      host.app.removeEventListener(POSTED, posted);
      layer.dispose();
      visit = undefined;
    },
  };
}
