import { afterEach, expect, it, vi } from 'vitest';
import type { Row } from '../src/engine/protocol.ts';
import { setLang } from '../src/shared/i18n.ts';
import type { Keeper } from '../src/views/feed-place.ts';
import { mountProfileKinds } from '../src/views/profile-kinds.ts';
import { account, vaultEnv } from './vault-ui-fixture.ts';

const cleanup: (() => void)[] = [];

afterEach(() => {
  for (const dispose of cleanup.splice(0)) dispose();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  setLang('en');
});

function fixture(attached = true) {
  setLang('en');
  const frames = new Map<number, FrameRequestCallback>();
  let serial = 0;
  let resize = (): void => {};
  const disconnect = vi.fn();
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => {
    frames.set(++serial, fn);
    return serial;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(fn: () => void) {
        resize = fn;
      }
      observe() {}
      disconnect = disconnect;
    },
  );
  let header = document.createElement('section');
  if (attached) document.body.append(header);
  const row = { kind: 'profile', author: account().author } as Row;
  const state = { show: 'all' };
  const fixture = vaultEnv({}, 3);
  cleanup.push(fixture.dispose);
  const env = fixture.env;
  const keeper = { set() {} } as unknown as Keeper;
  let bar: HTMLElement;
  const buttons = (): void => {
    for (const [i, button] of [...bar.querySelectorAll<HTMLElement>('.pkind')].entries()) {
      Object.defineProperty(button, 'offsetHeight', { configurable: true, value: 70 });
      button.getBoundingClientRect = () => new DOMRect(0, 10 + i * 70 - bar.scrollTop, 70, 70);
    }
  };
  const kinds = mountProfileKinds({ env, keeper, state, save() {}, reopen: buttons });
  kinds.seat(header, row);
  bar = header.querySelector<HTMLElement>('.pkinds')!;
  let top = 0;
  Object.defineProperties(bar, {
    clientHeight: { get: () => (bar.isConnected ? 370 : 0) },
    scrollHeight: { get: () => (bar.isConnected ? 560 : 0) },
    scrollTop: {
      get: () => top,
      set: (value: number) => {
        top = bar.isConnected ? Math.min(190, Math.max(0, value)) : 0;
      },
    },
  });
  bar.getBoundingClientRect = () => new DOMRect(0, 10, 70, bar.clientHeight);
  buttons();
  const flush = (): void => {
    const pending = [...frames.values()];
    frames.clear();
    for (const fn of pending) fn(0);
  };
  const replace = (): void => {
    header.remove();
    // Chromium resets a nested scroller when its old profile header is removed.
    bar.scrollTop = 0;
    bar.dispatchEvent(new Event('scroll'));
    header = document.createElement('section');
    document.body.append(header);
    kinds.seat(header, row);
  };
  const scroll = (value: number): void => {
    bar.scrollTop = value;
    bar.dispatchEvent(new Event('scroll'));
  };
  return {
    bar,
    kinds,
    flush,
    replace,
    scroll,
    disconnect,
    resize: () => resize(),
    attach: () => document.body.append(header),
    hide: () => {
      header.remove();
      bar.scrollTop = 0;
      bar.dispatchEvent(new Event('scroll'));
    },
  };
}

it('retains an initial selection reveal until a detached bar becomes measurable', () => {
  const f = fixture(false);
  f.flush();
  expect(f.bar.scrollTop).toBe(0);
  f.attach();
  f.resize();
  f.flush();
  expect(f.bar.scrollTop).toBe(190);
  f.kinds.dispose();
  expect(f.disconnect).toHaveBeenCalledOnce();
});

it('preserves the revealed position immediately when a profile count replaces its header', () => {
  const f = fixture();
  f.flush();
  expect(f.bar.scrollTop).toBe(190);
  f.replace();
  expect(f.bar.scrollTop).toBe(190);
  f.flush();
  expect(f.bar.scrollTop).toBe(190);
  f.kinds.dispose();
});

it.each([0, 35])(
  'keeps manual scroll %i through arrival redraws, then reveals an explicit selection',
  (top) => {
    const f = fixture();
    f.flush();
    f.scroll(top);
    f.replace();
    f.flush();
    f.resize();
    f.flush();
    expect(f.bar.scrollTop).toBe(top);
    f.bar.querySelector<HTMLButtonElement>('.pkind')!.click();
    f.flush();
    expect(f.bar.scrollTop).toBe(0);
    f.bar.querySelector<HTMLButtonElement>('.pkind:last-child')!.click();
    f.flush();
    expect(f.bar.scrollTop).toBe(190);
    f.kinds.dispose();
  },
);

it('restores vertical position when returning to an already-seated hidden tab', () => {
  const f = fixture();
  f.flush();
  for (const top of [190, 35, 0]) {
    f.scroll(top);
    f.hide();
    f.resize();
    f.attach();
    f.resize();
    f.flush();
    expect(f.bar.scrollTop).toBe(top);
  }
  f.kinds.dispose();
});
