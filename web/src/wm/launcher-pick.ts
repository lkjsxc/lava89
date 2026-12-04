import type { Engine } from '../engine/client.ts';
import { linkedView } from '../shared/incoming-link.ts';
import { CHOICES } from './choices.ts';
import type { Choice } from './launcher.ts';

export type PickSource = {
  engine: Engine;
  /** The mounted element of the tab, if any. */
  el: (tab: string) => HTMLElement | undefined;
  has: (tab: string) => boolean;
  live: () => boolean;
  report: (text: string) => void;
  /** A fresh tab of `kind` replaces `tab`. */
  replace: (tab: string, kind: string, state?: object) => void;
  /** A napplet link opens beside `tab` instead of replacing it. */
  openNapplet: (tab: string, state?: object) => void;
  close: (tab: string) => void;
};

/** What the new-tab launcher of `tab` offers and does on a pick. */
export const launcherFor = (s: PickSource) => (tab: string) => ({
  ...CHOICES,
  async pick(c: Choice) {
    const mounted = s.el(tab);
    const kind = c.link ? await linkedView(s.engine, c.link, s.report) : c.kind;
    if (!kind || !s.live() || !s.has(tab) || s.el(tab) !== mounted) return;
    if (c.ownProfile) {
      const pubkey = s.engine.me();
      if (pubkey) s.replace(tab, 'profile', { pubkey });
      return;
    }
    if (kind === 'my-activity' && !s.engine.me()) return;
    if (kind === 'napplet' && c.link) return s.openNapplet(tab, c.state);
    s.replace(tab, c.kind === 'their-home' ? c.kind : kind, c.state);
  },
  close: () => s.close(tab),
});
