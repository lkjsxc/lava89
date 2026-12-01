// The old origin keeps everything. Only explicitly owned non-secret UI records cross origins.
export const OLD = 'https://lkjstr.lkjsxc.com';
export const NEW = 'https://lava89.lkjsxc.com';
export const DONE = 'lava89:move-complete-v1';
export const BACKUP = '/?lava89-backup=1';
export const MAX_BYTES = 6 * 1024 * 1024;
export type Entry = [string, string];

const exact = new Set([
  'settings',
  'defaults',
  'migration',
  'saved-napplets',
  'articles',
  'volume',
  'emoji:used:2',
  'emoji:tone',
  'emoji:shapes',
]);
const secret =
  /(?:nsec1[a-z0-9]{20,}|nostr\+walletconnect:|nostrwalletconnect:|nostrconnect:|bunker:)/i;

export function allowed(key: string, value: string): boolean {
  if (!key.startsWith('lkjstr:') || secret.test(value)) return false;
  const name = key.slice(7);
  return exact.has(name) || /^(?:layout:|closed:|view:|settings:clientTag:|relays:)/.test(name);
}

export function snapshot(storage: Storage): { entries: Entry[]; excluded: boolean } {
  const entries: Entry[] = [];
  let excluded = false;
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key?.startsWith('lkjstr:')) continue;
    const value = storage.getItem(key);
    if (value === null) continue;
    if (allowed(key, value)) entries.push([key, value]);
    else if (secret.test(value)) excluded = true;
  }
  entries.sort(([a], [b]) => a.localeCompare(b));
  return { entries, excluded };
}

export function valid(value: unknown): value is Entry[] {
  if (!Array.isArray(value) || value.length > 8192) return false;
  let size = 0;
  const keys = new Set<string>();
  for (const e of value) {
    if (
      !Array.isArray(e) ||
      e.length !== 2 ||
      typeof e[0] !== 'string' ||
      typeof e[1] !== 'string' ||
      !allowed(e[0], e[1]) ||
      keys.has(e[0])
    )
      return false;
    size += 2 * (e[0].length + e[1].length);
    if (size > MAX_BYTES) return false;
    keys.add(e[0]);
  }
  return true;
}

// Never overwrite a different, already-existing workspace without explicit resolution.
// The write set is rolled back on quota/verification failures; the source is never deleted.
export function receive(storage: Storage, entries: Entry[]): 'ok' | 'conflict' | 'failed' {
  if (!valid(entries)) return 'failed';
  const changed: string[] = [];
  try {
    if (
      entries.some(([key, value]) => {
        const old = storage.getItem(key);
        return old !== null && old !== value;
      })
    )
      return 'conflict';
    for (const [key, value] of entries) {
      if (storage.getItem(key) === value) continue;
      changed.push(key);
      storage.setItem(key, value);
    }
    if (!entries.every(([key, value]) => storage.getItem(key) === value)) throw new Error();
    return 'ok';
  } catch {
    for (const key of changed) {
      try {
        storage.removeItem(key);
      } catch {
        /* source remains intact */
      }
    }
    return 'failed';
  }
}

export function target(location: Pick<Location, 'pathname' | 'search' | 'hash'>): string {
  const url = new URL(NEW);
  url.pathname = location.pathname;
  url.search = location.search;
  url.hash = location.hash;
  return url.href;
}
