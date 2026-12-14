import { afterEach, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, parseSettings, type Settings } from '../src/shared/settings.ts';
import { createHost } from '../src/wm/host.ts';
import { TAB_MIN_PX, wantsMarks } from '../src/wm/tab-fit.ts';

it('gives a narrow tile marks only when its titles would be cramped', () => {
  // 300px of room: five tabs get 58px each, two get 149px.
  expect(wantsMarks(390, 300, 5, TAB_MIN_PX)).toBe(true);
  expect(wantsMarks(390, 300, 2, TAB_MIN_PX)).toBe(false);
  expect(wantsMarks(390, 300, 1, TAB_MIN_PX)).toBe(false);
  // A tile of normal width keeps readable titles and scrolls, however many tabs it holds.
  expect(wantsMarks(520, 300, 12, TAB_MIN_PX)).toBe(false);
  // A reader who set narrow tabs has said what is readable to them.
  expect(wantsMarks(390, 300, 5, 50)).toBe(false);
});

it('reads both positions, keeping an old explicit top and refusing unknown values', () => {
  expect(parseSettings({})).toMatchObject({ barAt: 'device', tabsAt: 'bar' });
  expect(parseSettings({ barAt: 'top', tabsAt: 'bottom' })).toMatchObject({
    barAt: 'top',
    tabsAt: 'bottom',
  });
  expect(parseSettings({ barAt: 'left', tabsAt: 'side' })).toMatchObject({
    barAt: 'device',
    tabsAt: 'bar',
  });
});

let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
  dispose = undefined;
  vi.unstubAllGlobals();
});

function place(phone: boolean, s: Partial<Settings>): { bar: boolean; tabs: boolean } {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: phone && query === '(max-width: 480px)',
    addEventListener() {},
    removeEventListener() {},
  }));
  dispose?.();
  const host = createHost();
  dispose = host.dispose;
  host.look({ ...DEFAULT_SETTINGS, ...s });
  const cls = host.app.classList;
  return { bar: cls.contains('bar-bottom'), tabs: cls.contains('tabs-bottom') };
}

it('puts tile tab bars where the bar is unless the reader chose an edge for them', () => {
  expect(place(true, {})).toEqual({ bar: true, tabs: true });
  expect(place(false, {})).toEqual({ bar: false, tabs: false });
  expect(place(true, { barAt: 'top' })).toEqual({ bar: false, tabs: false });
  expect(place(false, { barAt: 'bottom' })).toEqual({ bar: true, tabs: true });
  expect(place(true, { tabsAt: 'top' })).toEqual({ bar: true, tabs: false });
  expect(place(false, { tabsAt: 'bottom' })).toEqual({ bar: false, tabs: true });
});
