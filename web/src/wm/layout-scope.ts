import { kv } from '../shared/storage.ts';
import { PHONE_LAYOUT_WIDTH } from './presets.ts';

export type LayoutScope = 'phone' | 'wide';
export const layoutScope = (width = globalThis.innerWidth): LayoutScope =>
  width < PHONE_LAYOUT_WIDTH ? 'phone' : 'wide';

// Existing installations keep their old keys in the first family opened after upgrade.
// The other family has independent local layouts, even in another tab of the same browser.
export function scopedLayoutKeys(scope?: LayoutScope) {
  const marker = 'wm:legacyLayoutScope';
  let legacy = kv.get(marker);
  if (scope && legacy !== 'phone' && legacy !== 'wide') {
    legacy = scope;
    kv.set(marker, scope);
  }
  const main = 'layout:main';
  const prefix = scope && scope !== legacy ? `layout:${scope}:main` : main;
  const has = (key: string, base: string): boolean => key === base || key.startsWith(`${base}:`);
  return {
    physical(key: string): string {
      return has(key, main) ? prefix + key.slice(main.length) : key;
    },
    logical(key: string): string | undefined {
      if (has(key, 'layout:guest')) return key;
      if (has(key, prefix)) return main + key.slice(prefix.length);
      return undefined;
    },
  };
}
