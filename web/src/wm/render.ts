// Builds pane/split DOM for a layout. Rebuilt only on structural change; resize mutates flex-grow in place.
// A tile that fills the workspace is drawn alone; a folded tile is its strip alone (upright in a row) and holds no body,
// so its tab is off the page like a tab behind another.
import type { Author } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { type IconName, icon } from '../shared/icons.ts';
import { keyCaps } from '../shared/keys.ts';
import {
  filled,
  type LayoutNode,
  type PaneNode,
  type SplitNode,
  type ViewId,
  type Zoom,
} from './layout.ts';
import { closeButton, forgetStrips, strip, watchVertical } from './strip.ts';
import { tabMark } from './tab-mark.ts';

export type RenderCtx = {
  title(view: ViewId): string;
  tooltip?(view: ViewId): string;
  /** The person a profile-scoped tab is about: its rail mark is their face, not the kind's icon. */
  person(view: ViewId): Author | undefined;
  onTabDown(view: ViewId, e: PointerEvent): void;
  onTabClick(view: ViewId, focus?: boolean): void;
  onClose(view: ViewId): void;
  onNewTab(pane: PaneNode): void;
  /** Clicks on × that close a tab (a guard against closing by accident). */
  closeClicks(): number;
  onPaneMenu(pane: PaneNode, button: HTMLElement): void;
  /** A narrow screen: the head keeps its tabs and "..." alone; Maximize and Collapse are in the menu. */
  narrow(): boolean;
  /** Fills the workspace with the tile, folds it, or (`undefined`) gives it its place again. */
  onZoom(pane: PaneNode, zoom?: Zoom): void;
  canFold(pane: PaneNode): boolean;
  onHandleDown(split: SplitNode, index: number, e: PointerEvent, cells: HTMLElement[]): void;
};
export type Rendered = {
  el: HTMLElement;
  handles: HTMLElement[];
  bodies: Map<ViewId, HTMLElement>;
  panes: Map<string, HTMLElement>;
};

export function renderLayout(root: LayoutNode, ctx: RenderCtx): Rendered {
  const out: Rendered = {
    el: document.createElement('div'),
    handles: [],
    bodies: new Map(),
    panes: new Map(),
  };
  forgetStrips();
  const max = filled(root);
  out.el = max
    ? renderPane(max, ctx, out)
    : root.type === 'pane'
      ? renderPane(root, ctx, out, false, true)
      : renderSplit(root, ctx, out);
  return out;
}

function renderNode(node: LayoutNode, ctx: RenderCtx, out: Rendered, upright = false): HTMLElement {
  return node.type === 'pane'
    ? renderPane(node, ctx, out, node.zoom === 'min' && upright)
    : renderSplit(node, ctx, out);
}

/** After "…" in every state, so the three never move: maximize, then collapse. The one that is on is indigo
 * and undoes itself; the other still acts from there (a collapsed tile maximizes at once). None for a lone tile. */
function zoomButtons(p: PaneNode, ctx: RenderCtx, lone: boolean): HTMLElement[] {
  if (lone) return [];
  const button = (name: IconName, title: string, on: boolean, zoom?: Zoom, disabled = false) =>
    h(
      'button',
      {
        class: on ? 'icon zoom on' : 'icon zoom',
        title,
        'aria-label': title,
        'aria-pressed': on,
        disabled,
        onclick: () => ctx.onZoom(p, zoom),
      },
      icon(name),
    );
  const max = p.zoom === 'max';
  const min = p.zoom === 'min';
  return [
    max
      ? button('unfill', t('pane.unfill', { key: keyCaps('tileRestore')[0] ?? '' }), true)
      : button('fill', t('pane.fill', { key: keyCaps('tileFill')[0] ?? '' }), false, 'max'),
    min
      ? button('unfold', t('pane.unfold'), true)
      : button('fold', t('pane.fold'), false, 'min', !ctx.canFold(p)),
  ];
}

function renderPane(
  p: PaneNode,
  ctx: RenderCtx,
  out: Rendered,
  upright = false,
  lone = false,
): HTMLElement {
  const tab = (view: ViewId): HTMLElement => {
    const active = view === p.active;
    const title = ctx.title(view);
    const close = closeButton(ctx.closeClicks, () => ctx.onClose(view));
    const pick = h(
      'button',
      {
        type: 'button',
        class: 'tab-pick',
        role: 'tab',
        'aria-selected': active,
        'aria-label': title,
        onclick: (e) => {
          if (!e.isTrusted || (e as MouseEvent).detail === 0) ctx.onTabClick(view, true);
        },
      },
      tabMark(view, title, ctx.person(view)),
      h('span', null, title),
    );
    const el: HTMLElement = h(
      'div',
      {
        class: active ? 'tab active' : 'tab',
        'data-view': view,
        role: 'presentation',
        title: ctx.tooltip?.(view) ?? title,
        oncontextmenu: (e) => e.preventDefault(),
      },
      pick,
      close,
    );
    // Hint extensions and assistive tools can send a mouse sequence without a captured pointer.
    el.addEventListener('pointerdown', (e) => {
      if (e.isTrusted) ctx.onTabDown(view, e);
    });
    // Middle click closes at once (and never starts the browser's autoscroll).
    el.addEventListener('mousedown', (e) => void (e.button === 1 && e.preventDefault()));
    el.addEventListener('auxclick', (e) => void (e.button === 1 && ctx.onClose(view)));
    return el;
  };
  const folded = p.zoom === 'min';
  const menu: HTMLElement = h(
    'button',
    { class: 'icon', title: t('pane.menu'), onclick: () => ctx.onPaneMenu(p, menu) },
    '…',
  );
  // On a wide screen "..." and the two zoom buttons stand first in every state and never scroll; on a narrow one "..."
  // stands alone and the menu carries both. A folded tile's background still opens the tile.
  const zoom = ctx.narrow() ? [] : zoomButtons(p, ctx, lone);
  const bar = strip(
    [menu, ...zoom],
    p.tabs.map(tab),
    p.vtabs || upright,
    () => ctx.onTabClick(p.active, true),
    folded ? undefined : () => ctx.onNewTab(p),
  );
  if (folded) {
    bar.title = t('pane.unfold');
    const row = bar.querySelector('.tabrow');
    bar.addEventListener(
      'click',
      (e) => void ((e.target === bar || e.target === row) && ctx.onZoom(p)),
    );
  }
  const cls = `pane${folded ? ' min' : p.vtabs ? ' vtabs' : ''}${upright ? ' upright' : ''}${p.zoom === 'max' ? ' max' : ''}`;
  const el = h('div', { class: cls, 'data-pane': p.id }, bar);
  if (!folded) {
    const body = h('div', { class: 'body own', 'data-view': p.active });
    out.bodies.set(p.active, body);
    el.append(body);
  }
  if (el.classList.contains('vtabs')) watchVertical(el);
  out.panes.set(p.id, el);
  return el;
}

function renderSplit(s: SplitNode, ctx: RenderCtx, out: Rendered): HTMLElement {
  const el = h('div', { class: `split ${s.dir}`, 'data-split': s.id });
  // A handle moves the nearest open tiles on either side; with none on one side it is only a line.
  const open = s.children.map((c) => !(c.type === 'pane' && c.zoom === 'min'));
  // The open tiles share all the room (flex-grow summing to less than 1 would leave some empty).
  const share = s.sizes.reduce((sum, z, i) => sum + (open[i] ? z : 0), 0) || 1;
  s.children.forEach((child, i) => {
    if (i > 0) {
      const live = open.slice(0, i).includes(true) && open.slice(i).includes(true);
      const handle = h('div', { class: live ? 'handle' : 'handle still' });
      if (live) {
        // After release redraws the divider, a short touch can synthesize a click on a nearby control.
        handle.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
        handle.addEventListener('pointerdown', (e) => {
          const cells = handle.parentElement?.querySelectorAll<HTMLElement>(':scope > .cell');
          if (cells) ctx.onHandleDown(s, i - 1, e, Array.from(cells));
        });
      }
      out.handles.push(handle);
      el.append(handle);
    }
    const cell = h(
      'div',
      {
        class: open[i] ? 'cell' : 'cell min',
        style: `flex:${(s.sizes[i] ?? 1) / (open[i] ? share : 1)} 1 0px`,
      },
      renderNode(child, ctx, out, s.dir === 'row'),
    );
    el.append(cell);
  });
  return el;
}
