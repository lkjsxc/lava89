// The phone's Post layer on the mock engine: a successful publish closes it and returns to where the reader was;
// closing without posting keeps the draft; and the layer is as tall as the visual viewport.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createEngine, type Transport } from '../src/engine/client.ts';
import { createMockEngine, type MockEngine } from '../src/engine/mock/engine.ts';
import type { FromEngine } from '../src/engine/protocol.ts';
import { createSettings } from '../src/shared/settings.ts';
import { createSignal } from '../src/shared/signal.ts';
import { loadViewState } from '../src/shared/view-state.ts';
import { mountCompose } from '../src/views/compose.ts';
import type { ViewEnv } from '../src/views/registry.ts';
import { createPostLayer } from '../src/wm/post-layer.ts';

let mock: MockEngine | undefined;
const cleanup: (() => void)[] = [];
beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  for (const off of cleanup.splice(0).reverse()) off();
  mock?.dispose();
  mock = undefined;
  document.body.replaceChildren();
  document.documentElement.className = '';
  localStorage.clear();
  vi.useRealTimers();
});

function phone() {
  let listener: ((m: FromEngine) => void) | undefined;
  mock = createMockEngine((m) => listener?.(m));
  const transport: Transport = {
    post: (m) => mock?.handle(m),
    listen: (fn) => void (listener = fn),
    close() {},
  };
  const engine = createEngine(transport);
  const app = document.createElement('div');
  const tile = document.createElement('div'); // where the reader was: the folded Post's tile
  const back = document.createElement('button');
  document.body.append(app, tile, back);
  back.focus();
  const view = document.createElement('div');
  view.className = 'view';
  view.dataset.kind = 'compose';
  const env = {
    engine,
    instance: 'post-layer-test',
    visible: createSignal(true),
    settings: createSettings(),
    layer: document.createElement('div'),
    open: vi.fn(),
    close: vi.fn(),
  } as unknown as ViewEnv;
  document.body.append(env.layer);
  const off = mountCompose(view, env);
  if (off) cleanup.push(off);
  const done = vi.fn();
  const layer = createPostLayer(app, () => view, done);
  cleanup.push(layer.dispose);
  const field = () => view.querySelector('textarea') as HTMLTextAreaElement;
  const type = (text: string) => {
    field().value = text;
    field().dispatchEvent(new Event('input'));
  };
  return { app, back, view, layer, done, field, type, engine };
}

it('opens over the workspace with the composer in it and the keyboard in the field', () => {
  const x = phone();
  x.layer.open('compose');
  const el = x.app.querySelector<HTMLElement>('.post-layer')!;
  expect(el.getAttribute('role')).toBe('dialog');
  expect(el.contains(x.view)).toBe(true);
  expect(document.activeElement).toBe(x.field());
  expect(x.layer.isOpen()).toBe(true);
});

it('closes itself after a successful publish and goes back to where the reader was', async () => {
  const x = phone();
  await vi.waitFor(() => expect(x.engine.me()).not.toBe(''));
  x.layer.open('compose');
  x.type('a calm note from a phone');
  (x.view.querySelector('.cbar .primary') as HTMLButtonElement).click();
  await vi.waitFor(() => expect(x.app.querySelector('.post-layer')).toBeNull());
  expect(x.layer.isOpen()).toBe(false);
  expect(x.done).toHaveBeenCalledTimes(1);
  expect(x.view.isConnected).toBe(false);
  expect(document.activeElement).toBe(x.back);
  expect(x.field().value).toBe('');
});

it('keeps the draft when closed without posting', () => {
  const x = phone();
  x.layer.open('compose');
  x.type('not sent yet');
  x.app.querySelector<HTMLButtonElement>('.post-head button')!.click();
  expect(x.app.querySelector('.post-layer')).toBeNull();
  expect(x.done).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(x.back);
  x.layer.open('compose');
  expect(x.field().value).toBe('not sent yet');
  expect(loadViewState<{ text: string }>('post-layer-test').text).toBe('not sent yet');
});

it('closes on Escape and follows the visual viewport', () => {
  const listeners = new Map<string, () => void>();
  const port = {
    height: 320,
    offsetTop: 0,
    addEventListener: (type: string, fn: () => void) => void listeners.set(type, fn),
    removeEventListener: (type: string) => void listeners.delete(type),
  };
  vi.stubGlobal('visualViewport', port);
  try {
    const x = phone();
    x.layer.open('compose');
    const el = x.app.querySelector<HTMLElement>('.post-layer')!;
    expect(el.style.getPropertyValue('--vvh')).toBe('320px');
    port.height = 250; // the keyboard opens
    port.offsetTop = 12;
    listeners.get('resize')?.();
    expect(el.style.getPropertyValue('--vvh')).toBe('250px');
    expect(el.style.getPropertyValue('--vvt')).toBe('12px');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(x.layer.isOpen()).toBe(false);
    expect(listeners.size).toBe(0);
  } finally {
    vi.unstubAllGlobals();
  }
});
