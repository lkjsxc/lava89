// Views that no longer exist, named by an old saved layout, and what their tabs open instead.
import { kindOf } from '../views/registry.ts';
import * as L from './layout.ts';

/** The Create account page is gone (owner, 2026-12-02 23:46): a saved tab that names it opens Accounts. */
export function withoutJoin(saved: L.LayoutNode): L.LayoutNode {
  const gone = L.panes(saved).flatMap((p) => p.tabs.filter((t) => kindOf(t) === 'join'));
  return gone.reduce((root, tab) => L.replaceView(root, tab, 'account'), saved);
}
