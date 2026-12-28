// What belongs to one browser window or one screen size stays there: which workspace a window shows, and what the
// tabs of the layout for the other screen size hold.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Transport } from '../src/engine/client.ts';
import { createMockEngine } from '../src/engine/mock/engine.ts';
import type { FromEngine } from '../src/engine/protocol.ts';
import { kv } from '../src/shared/storage.ts';
import { loadViewState } from '../src/shared/view-state.ts';
import { createBarClose } from '../src/wm/bar-close.ts';
import { createWmController } from '../src/wm/controller.ts';
import type { Host } from '../src/wm/host.ts';
import type { LayoutScope } from '../src/wm/layout-scope.ts';
import { createWmStore } from '../src/wm/store.ts';
import { vaultEnv } from './vault-ui-fixture.ts';

vi.mock('../src/views/registry.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/views/registry.ts')>();
  return {
    ...actual,
    viewOf(tab: string) {
      const view = actual.viewOf(tab);
      return view && { ...view, mount: () => () => undefined };
    },
  };
});
vi.mock('../src/engine/storage-authority.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/engine/storage-authority.ts')>()),
  pageStorageLease: async () => true,
}));
vi.mock('../src/engine/startup.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/engine/startup.ts')>()),
  async createTransport(): Promise<Transport> {
    let listener: ((m: FromEngine) => void) | undefined;
    const mock = createMockEngine((m) => listener?.(m));
    return {
      post: (m) => mock.handle(m),
      listen: (fn) => void (listener = fn),
      close: () => mock.dispose(),
    };
  },
}));

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('__REAL_ENGINE__', false);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  );
});
afterEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
  vi.unstubAllGlobals();
});

it('switches to the workspace that another browser window chose last', async () => {
  await import('../src/main.ts');
  const chips = [...document.querySelectorAll<HTMLElement>('lava89-spaces button')];
  const on = () => chips.findIndex((chip) => chip.classList.contains('on')) + 1;
  expect(on()).toBe(1);
  // The other window switches to workspace 3.
  const key = 'lkjstr:layout:main:spaces';
  const newValue = JSON.stringify({ active: 3 });
  localStorage.setItem(key, newValue);
  window.dispatchEvent(new StorageEvent('storage', { key, newValue }));
  expect(on()).toBe(1);
  chips[2]?.click();
  expect(on()).toBe(3);
});

it('keeps what a wide tab holds when a narrow screen opens and closes one of the same kind', () => {
  const visit = (scope: LayoutScope) => {
    const f = vaultEnv();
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
    const store = createWmStore(scope);
    const wm = createWmController(f.env, host, store.space('main', 1));
    return {
      wm,
      leave() {
        wm.dispose();
        store.dispose();
        f.dispose();
      },
    };
  };
  const wide = visit('wide');
  wide.wm.open('thread', { ref: 'first' });
  wide.leave();
  const phone = visit('phone');
  phone.wm.open('thread', { ref: 'second' });
  expect(JSON.stringify(kv.get('layout:main'))).toContain('"thread"');
  expect(loadViewState('main1:thread')).toMatchObject({ ref: 'first' });
  phone.wm.drop('thread');
  expect(loadViewState('main1:thread')).toMatchObject({ ref: 'first' });
  phone.leave();
});
