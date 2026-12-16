// What the UI keeps on this device: settings, layouts and each tab's own state, one JSON value per key under
// `lkjstr:` in localStorage. Reads are synchronous, so the first frame already shows the saved state. A change made
// in another browser tab arrives through `onChanged` (the `storage` event never fires in the tab that wrote).
let writable = true;
export function setStorageWritable(value: boolean): void {
  writable = value;
}

const PREFIX = 'lkjstr:';
const memory = new Map<string, string>(); // bound: used only when the browser refuses storage; one entry per key

const decoded = new Map<string, { raw: string; value: unknown }>(); // bound: one per stored UI key

const backend = (): Storage | null => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null; // storage blocked: keep working for this session
  }
};
const parse = (raw: string | null | undefined): unknown => {
  if (raw === null || raw === undefined) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
};

export const kv = {
  get(key: string): unknown {
    const s = backend();
    const raw = memory.get(key) ?? s?.getItem(PREFIX + key);
    if (raw === undefined || raw === null) {
      decoded.delete(key);
      return undefined;
    }
    const cached = decoded.get(key);
    if (cached?.raw === raw) return cached.value;
    const value = parse(raw);
    decoded.set(key, { raw, value });
    return value;
  },
  set(key: string, value: unknown): void {
    if (!writable) return;
    const raw = JSON.stringify(value);
    decoded.set(key, { raw, value });
    try {
      const s = backend();
      if (s) {
        s.setItem(PREFIX + key, raw);
        memory.delete(key);
      } else memory.set(key, raw);
    } catch {
      memory.set(key, raw); // quota: this session only
    }
  },
  /** Writes so that it survives a reload, as far as this browser keeps anything (refused storage: this session, as
   * every key); false when the device has no room, and then nothing changes. */
  durably(key: string, value: unknown): boolean {
    if (!writable) return false;
    if (backend()) return kv.persist(key, value);
    kv.set(key, value);
    return true;
  },
  persist(key: string, value: unknown): boolean {
    if (!writable) return false;
    try {
      const s = backend();
      if (!s) return false;
      const raw = JSON.stringify(value);
      s.setItem(PREFIX + key, raw);
      memory.delete(key);
      return true;
    } catch {
      return false;
    }
  },
  remove(key: string): void {
    if (!writable) return;
    backend()?.removeItem(PREFIX + key);
    memory.delete(key);
    decoded.delete(key);
  },
  keys(prefix = ''): string[] {
    const s = backend();
    const all = s
      ? Array.from({ length: s.length }, (_, i) => s.key(i) ?? '')
          .filter((k) => k.startsWith(PREFIX))
          .map((k) => k.slice(PREFIX.length))
      : [...memory.keys()];
    if (s && memory.size) {
      const seen = new Set(all);
      for (const key of memory.keys()) if (!seen.has(key)) all.push(key);
    }
    return all.filter((k) => k.startsWith(prefix));
  },
  /** Changes made by other browser tabs of this origin (`value` is undefined for a removal). */
  onChanged(fn: (key: string, value: unknown) => void): () => void {
    const listener = (e: StorageEvent): void => {
      if (e.key?.startsWith(PREFIX)) fn(e.key.slice(PREFIX.length), parse(e.newValue));
    };
    globalThis.addEventListener('storage', listener);
    return () => globalThis.removeEventListener('storage', listener);
  },
};
