import * as L from 'lava89-tiles';
import type { Engine } from '../engine/client.ts';
import { linkedView } from '../shared/incoming-link.ts';
import { kindOf } from '../views/registry.ts';
import type { Command } from './commands.ts';
import { NEW_TAB } from './launcher.ts';
import type { TabFinder } from './tab-search.ts';

/** What the command field sees of one workspace: its tabs (new-tab placeholders left out), the current tile and the opener. */
export type FinderSource = {
  engine: Engine;
  root: () => L.LayoutNode;
  cur: () => L.PaneNode | undefined;
  anchor: () => HTMLElement;
  title: (tab: string) => string;
  other?: Pick<TabFinder, 'tabs' | 'show' | 'commands'>;
  commands: () => readonly Command[];
  newTab: () => void;
  show: (tab: string) => void;
  /** Opens `kind` in a new tab from the tab `from`. */
  open: (from: string, kind: string, state?: object) => void;
  report: (text: string) => void;
  live: () => boolean;
  front: () => HTMLElement | undefined;
};

export function createFinder(s: FinderSource): TabFinder {
  return {
    engine: s.engine,
    anchor: s.anchor,
    tabs: () => [
      ...L.views(s.root())
        .filter((v) => kindOf(v) !== NEW_TAB)
        .map((tab) => ({ tab, title: s.title(tab), here: s.cur()?.tabs.includes(tab) === true })),
      ...(s.other?.tabs() ?? []),
    ],
    show: (tab, workspace) => (workspace ? s.other?.show(tab, workspace) : s.show(tab)),
    async open(kind, state, link) {
      const from = s.cur()?.active ?? '';
      const route = link ? await linkedView(s.engine, link, s.report) : kind;
      if (route && s.live()) s.open(from, kind === 'their-home' ? kind : route, state);
    },
    commands: () => [...s.commands(), ...(s.other?.commands?.() ?? [])],
    newTab: s.newTab,
    front: s.front,
  };
}
