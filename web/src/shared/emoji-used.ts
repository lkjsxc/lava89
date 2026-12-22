// Device picks and the account's public reaction history meet in one frequently-used list. Device picks and skin
// tone stay in UI storage; reaction history stays in the engine and is never written here.
import { kv } from './storage.ts';

/** A Unicode emoji, or `:code:` with the `url` of its picture and the `address` of its set when known. */
export type Picked = {
  readonly emoji: string;
  readonly url?: string;
  readonly address?: string;
  readonly source?: string;
  readonly set?: string;
};
export type Used = Picked & { readonly n: number; readonly at: number };

const USED = 'emoji:used:2';
const TONE = 'emoji:tone';
/** Kept: enough that a favourite survives a run of one-off picks. Shown: two rows of the picker. */
const KEEP = 48;
export const SHOWN = 16;
const DAY = 86_400_000;

const valid = (x: unknown): x is Used =>
  typeof (x as Used)?.emoji === 'string' &&
  Number.isFinite((x as Used).n) &&
  (x as Used).n > 0 &&
  Number.isFinite((x as Used).at) &&
  (x as Used).at >= 0 &&
  ['url', 'address', 'source', 'set'].every((key) => {
    const value = (x as unknown as Record<string, unknown>)[key];
    return value === undefined || typeof value === 'string';
  });

function stored(): Used[] {
  const value = kv.get(USED);
  return Array.isArray(value) ? value.filter(valid).slice(0, KEEP) : [];
}

/** Weight of a pick: a count that halves every two weeks of not being picked. */
const weight = (u: Used, now: number): number => u.n * 0.5 ** ((now - u.at) / (14 * DAY));

/** The latest pick, then the rest by weight. Pure over the list given; tested. */
export function ordered(list: readonly Used[], now: number): Used[] {
  if (!list.length) return [];
  const latest = list.reduce((a, b) => (b.at > a.at ? b : a));
  const rest = list.filter((u) => u !== latest).sort((a, b) => weight(b, now) - weight(a, now));
  return [latest, ...rest];
}

const identity = (p: Picked): string =>
  JSON.stringify(p.url ? [p.source ?? '', p.emoji, p.url] : [p.emoji]);

/** Merge by picture provenance, or by Unicode emoji. Counts from the older source retain their age instead of
 * becoming fresh when the same emoji was picked on this device. Only the first 48 ranked identities survive. */
export function mergeUsage(
  device: readonly Used[],
  reactions: readonly Used[],
  now: number,
): Used[] {
  const merged = new Map<string, Used>(); // Bound: 48 device picks plus at most 500 reaction identities.
  for (const item of [...device, ...reactions]) {
    const key = identity(item);
    const old = merged.get(key);
    if (!old) {
      merged.set(key, item);
      continue;
    }
    const at = Math.max(old.at, item.at);
    const recent = old.at >= item.at ? old : item;
    const earlier = recent === old ? item : old;
    merged.set(key, {
      ...earlier,
      ...recent,
      at,
      n: weight(old, at) + weight(item, at),
    });
  }
  return ordered([...merged.values()], now).slice(0, KEEP);
}

/** One more pick. Pure; tested. */
export function withPick(list: readonly Used[], p: Picked, now: number): Used[] {
  const was = list.find((u) => identity(u) === identity(p));
  const next: Used = {
    emoji: p.emoji,
    ...(p.url ? { url: p.url } : {}),
    ...(p.address ? { address: p.address } : {}),
    ...(p.source ? { source: p.source } : {}),
    ...(p.set !== undefined ? { set: p.set } : {}),
    n: (was?.n ?? 0) + 1,
    at: now,
  };
  return ordered([next, ...list.filter((u) => u !== was)], now).slice(0, KEEP);
}

export function usedEmoji(now = Date.now(), reactions: readonly Used[] = []): Picked[] {
  return mergeUsage(stored(), reactions, now)
    .slice(0, SHOWN)
    .map(({ emoji, url, address, source, set }) => ({
      emoji,
      ...(url ? { url } : {}),
      ...(address ? { address } : {}),
      ...(source ? { source } : {}),
      ...(set !== undefined ? { set } : {}),
    }));
}

/** What Frequently used shows while a picker stays open: what it showed keeps its place, and what the latest
 * ranking adds only fills the free places after it. A background refresh (reactions made in another client, a pick in
 * another tab) never moves a cell under a finger; the new order is shown at the next opening. Pure; tested. */
export function steady(shown: readonly Picked[], next: readonly Picked[]): readonly Picked[] {
  const have = new Set(shown.map(identity));
  const added = next.filter((p) => !have.has(identity(p)));
  return added.length && shown.length < SHOWN
    ? [...shown, ...added.slice(0, SHOWN - shown.length)]
    : shown;
}

export function recordPick(p: Picked, now = Date.now()): void {
  kv.set(USED, withPick(stored(), p, now));
}

/** 0 for none, 1 to 5 from light to dark. */
export function skinTone(): number {
  const v = kv.get(TONE);
  return typeof v === 'number' && v >= 0 && v <= 5 ? Math.floor(v) : 0;
}
export const setSkinTone = (tone: number): void => kv.set(TONE, tone);
