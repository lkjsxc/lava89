import * as L from 'lava89-tiles';
import { afterEach, expect, it, vi } from 'vitest';
import type { ViewEnv } from '../src/views/registry.ts';
import { createBarClose } from '../src/wm/bar-close.ts';
import { createWmController } from '../src/wm/controller.ts';
import type { Host } from '../src/wm/host.ts';
import type { Space } from '../src/wm/spaces.ts';
import { vaultEnv } from './vault-ui-fixture.ts';

const mounted = vi.hoisted(() => new Map<string, { env: ViewEnv; button: HTMLButtonElement }>());
vi.mock('../src/views/registry.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/views/registry.ts')>();
  return {
    ...actual,
    viewOf(tab: string) {
      const view = actual.viewOf(tab);
      if (!view) return undefined;
      return {
        ...view,
        mount(el: HTMLElement, env: ViewEnv) {
          const button = document.createElement('button');
          button.textContent = 'Open child';
          el.append(button);
          mounted.set(tab, { env, button });
          return () => undefined;
        },
      };
    },
  };
});

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const dispose of cleanup.splice(0).reverse()) dispose();
  mounted.clear();
  document.body.replaceChildren();
  localStorage.clear();
  vi.unstubAllGlobals();
});

function fixture() {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  );
  const f = vaultEnv();
  let layout: L.LayoutNode = L.pane(['docs', 'settings']);
  let changed: (value: unknown) => void = () => undefined;
  const space: Space = {
    index: 1,
    stored: layout,
    save: (value) => {
      layout = value as L.LayoutNode;
    },
    watch: (fn) => {
      changed = fn;
      return () => undefined;
    },
  };
  const host: Host = {
    app: f.el,
    root: f.el,
    layer: f.env.layer,
    bar: document.createElement('header'),
    hints: { close() {}, key: () => false },
    closeTab: createBarClose(() => 1),
    look() {},
    dispose() {},
  };
  const wm = createWmController(f.env, host, space, 'origins');
  cleanup.push(f.dispose, wm.dispose);
  return {
    wm,
    active: () => L.panes(layout)[0]?.active,
    foreign(tabs: string[], active: string) {
      changed({ type: 'pane', id: 'foreign', tabs, active });
    },
    child() {
      const source = mounted.get('docs')!;
      source.button.focus();
      source.env.open('thread', {}, { from: source.button });
      return source.button;
    },
    closeChild: () => mounted.get('thread')!.env.close(),
  };
}

it('does not return to a different source instance that reused a closed tab ID', () => {
  const f = fixture();
  f.child();
  f.wm.drop('docs');
  f.wm.open('docs');
  f.wm.show('thread');
  f.closeChild();
  expect(f.active()).toBe('settings');
});

it('does not retain an origin when a foreign layout removes and reuses the destination ID', () => {
  const f = fixture();
  f.child();
  f.foreign(['docs', 'settings'], 'docs');
  f.foreign(['docs', 'settings', 'thread'], 'thread');
  f.closeChild();
  expect(f.active()).toBe('settings');
});

it('keeps a live hidden origin and restores its exact keyboard target on normal close', () => {
  const f = fixture();
  const button = f.child();
  expect(button.isConnected).toBe(false);
  f.closeChild();
  expect(f.active()).toBe('docs');
  expect(document.activeElement).toBe(button);
});
