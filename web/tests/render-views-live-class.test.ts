import { describe, expect, it } from 'vitest';
import type { LayoutNode } from '../src/wm/layout.ts';
import type { OwnViews } from '../src/wm/own-views.ts';
import type { Rendered } from '../src/wm/render.ts';
import { placeViews } from '../src/wm/render-views.ts';

// A tile's bar observers toggle `.marks` (tab-fit.ts) and `.rail` (strip.ts) on the live pane after a render.
// A later ordinary tab change must still reuse that pane: moving a napplet's iframe reloads it wherever the
// browser has no state-preserving moveBefore (the 390px smoke-napplet-retention path).
const pane = (view: string): HTMLElement => {
  const el = document.createElement('div');
  el.className = 'pane';
  el.dataset.pane = 'p-1';
  el.append(document.createElement('div'));
  el.firstElementChild!.className = 'strip';
  const body = document.createElement('div');
  body.className = 'body';
  body.dataset.view = view;
  el.append(body);
  return el;
};
const rendered = (view: string): Rendered => {
  const el = pane(view);
  const body = el.querySelector<HTMLElement>('.body')!;
  return { el, handles: [], bodies: new Map([[view, body]]), panes: new Map([['p-1', el]]) };
};

describe('placeViews across a live class', () => {
  for (const live of ['marks', 'rail', 'cur'])
    it(`keeps a hidden napplet in place when the old pane has .${live}`, () => {
      const host = document.createElement('div');
      document.body.append(host);
      const frame = document.createElement('iframe');
      const views = new Map<string, HTMLElement>([
        ['napplet', frame],
        ['home', document.createElement('section')],
      ]);
      const own = {
        el: (t: string) => views.get(t),
        mounted: (t: string) => views.get(t),
      } as unknown as OwnViews;
      const layout = (active: string): LayoutNode => ({
        type: 'pane',
        id: 'p-1',
        tabs: ['napplet', 'home'],
        active,
      });

      const first = rendered('napplet');
      placeViews(host, layout('napplet'), own, undefined, first);
      first.el.classList.add(live);
      const body = frame.parentElement;
      const second = rendered('home');
      placeViews(host, layout('home'), own, first, second);

      expect(host.children).toHaveLength(1);
      expect(host.firstElementChild).toBe(first.el);
      expect(frame.parentElement).toBe(body);
      expect(frame.hidden).toBe(true);
    });
});
