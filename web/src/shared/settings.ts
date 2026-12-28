// Settings: flat, typed, schema-described so the Settings view renders itself (as in ytenrich). Stored on this
// device; only values that differ from the defaults are kept, so changed defaults reach untouched settings.
import { createSignal, type Signal } from './signal.ts';
import { kv } from './storage.ts';

export type FilterRow = 'wide' | 'show' | 'hide';
export const DEFAULT_SETTINGS = {
  language: 'auto' as 'auto' | 'ja' | 'en',
  theme: 'system' as 'system' | 'light' | 'dark',
  uiScale: 1, // 1.00 = normal size
  tabScale: 1.2, // tab bars, on top of uiScale
  tabWidth: 95, // px, before the tab scale; 0 fits each tab to its title
  closeClicks: 1, // clicks on × that close a tab (1 = at once)
  textSize: 15, // px, note text
  avatarSize: 36, // px, avatars in lists
  autoplayAnimatedImages: true,
  soundOn: false,
  soundVolume: 25,
  soundTimeline: true,
  soundNotify: true,
  soundMine: true,
  mediaHeight: 320, // px, the tallest a picture is drawn in a list
  foldLines: 16, // note line heights of body content shown before it folds (0 = never fold)
  relativeTime: false, // "3m" instead of the time of day
  // The filter row at the top of timelines and notifications; `wide` hides it on a phone (owner Post 438297).
  filterRow: 'wide' as FilterRow,
  showRelayCount: false, // connected relays in the top bar
  // The bar (name, workspaces, search, Post, account) at this edge; `device` is the bottom on a phone, else the top.
  barAt: 'device' as 'device' | 'bottom' | 'top',
  // Every tile's tab bar at this edge; `bar` follows where the bar is (owner, Post 258471, 2026-12-14).
  tabsAt: 'bar' as 'bar' | 'bottom' | 'top',
  // Off, a note's buttons are in its "…" menu; an opened note keeps both (owner Post 438365).
  noteButtons: true,
  noteReactions: true, // the emoji and counts under a note
  linkPreviews: true,
  xPosts: true, // posts from X load in X's own frame without a press
  relaySync: true, // private application records (UI field added by settings slice)
  showSensitive: false, // content-warned notes open
  visitorFilter: true, // signed out, Global folds repeats and floods (signedOutGlobalFilter)
  jjEscape: false, // two quick j presses leave an editable field
  composeNew: false, // the composer key always opens a new tab instead of going to the open one
  dmWatch: true, // count-only private unread watch while this page is visible
  lockIdle: 0, // idle minutes; 0 leaves the session unlocked
  clientTag: true, // what the reader publishes says it was written with lava89
  /** The account's quick reaction (the Like button), kept per account on this device; null is the heart. */
  quickReaction: null as QuickReaction | null,
  reactionGrace: false,
};
/** What the Like button sends: a Unicode emoji, or a custom one by its code and picture (and set, when known). */
export type QuickReaction = {
  readonly emoji: string;
  readonly url?: string;
  readonly address?: string;
  readonly set?: string;
};
/** A stored quick reaction, or null when the value is not one (a heart is null: the default). */
export function parseQuickReaction(value: unknown): QuickReaction | null {
  if (typeof value !== 'object' || value === null) return null;
  const { emoji, url, address, set } = value as Record<string, unknown>;
  if (typeof emoji !== 'string' || !emoji || emoji.length > 64) return null;
  const custom = typeof url === 'string' && /^https?:\/\//.test(url) && /^:[\w-]+:$/.test(emoji);
  if (!custom && (emoji === '❤️' || emoji === '+')) return null;
  if (!custom && emoji.startsWith(':')) return null;
  return {
    emoji,
    ...(custom ? { url } : {}),
    ...(custom && typeof address === 'string' ? { address } : {}),
    ...(custom && typeof set === 'string' ? { set } : {}),
  };
}
export type Settings = typeof DEFAULT_SETTINGS;
export type SettingKey = keyof Settings;

type Kind =
  | { type: 'bool' }
  | { type: 'number'; min: number; max: number; step?: number }
  | { type: 'enum'; options: readonly string[] };
/** Texts come from the string table: `set.<key>` reads "Group: Title", `set.<key>.d` describes it. */
export type SettingField = { key: SettingKey } & Kind;

const BOOL: Kind = { type: 'bool' };
const num = (min: number, max: number, step?: number): Kind =>
  step ? { type: 'number', min, max, step } : { type: 'number', min, max };
const field = (key: SettingKey, kind: Kind): SettingField => ({ key, ...kind });

export const SETTINGS_SCHEMA: readonly SettingField[] = [
  field('language', { type: 'enum', options: ['auto', 'ja', 'en'] }),
  field('theme', { type: 'enum', options: ['system', 'light', 'dark'] }),
  field('textSize', num(11, 28)),
  field('avatarSize', num(16, 72)),
  field('mediaHeight', num(80, 1600, 10)),
  field('autoplayAnimatedImages', BOOL),
  field('foldLines', num(0, 200)),
  field('relativeTime', BOOL),
  field('filterRow', { type: 'enum', options: ['wide', 'show', 'hide'] }),
  field('showSensitive', BOOL),
  field('visitorFilter', BOOL),
  field('noteButtons', BOOL),
  field('noteReactions', BOOL),
  field('linkPreviews', BOOL),
  field('xPosts', BOOL),
  field('reactionGrace', BOOL),
  field('uiScale', num(0.5, 2, 0.05)),
  field('tabScale', num(0.8, 2, 0.05)),
  field('tabWidth', num(0, 400)),
  field('closeClicks', num(1, 5)),
  field('showRelayCount', BOOL),
  field('barAt', { type: 'enum', options: ['device', 'bottom', 'top'] }),
  field('tabsAt', { type: 'enum', options: ['bar', 'bottom', 'top'] }),
  field('jjEscape', BOOL),
  field('composeNew', BOOL),
  field('clientTag', BOOL),
  field('dmWatch', BOOL),
  field('lockIdle', num(0, 10080, 1)),
  field('soundOn', BOOL),
  field('soundVolume', num(0, 100, 5)),
  field('soundTimeline', BOOL),
  field('soundNotify', BOOL),
  field('soundMine', BOOL),
];

export const SETTINGS_KEY = 'settings';

export function parseSettings(value: unknown): Settings {
  const out: Settings = { ...DEFAULT_SETTINGS };
  if (typeof value !== 'object' || value === null) return out;
  const raw = value as Record<string, unknown>;
  if (typeof raw.relaySync === 'boolean') out.relaySync = raw.relaySync;
  // A reader who had switched the row off keeps it off; the next change of a setting stores the new name only.
  if (raw.showFilters === false) out.filterRow = 'hide';
  for (const f of SETTINGS_SCHEMA) {
    const v = raw[f.key];
    const ok =
      f.type === 'bool'
        ? typeof v === 'boolean'
        : f.type === 'number'
          ? typeof v === 'number' && v >= f.min && v <= f.max
          : typeof v === 'string' && f.options.includes(v);
    if (ok) (out as Record<string, unknown>)[f.key] = v;
  }
  return out;
}

/** The settings of this page, kept current with the other browser tabs. */
export function createSettings(initialAccount = '') {
  let account = initialAccount;
  const tagKey = () => `settings:clientTag:${account}`;
  const quickKey = () => `settings:quickReaction:${account}`;
  const read = (): Settings => {
    const result = parseSettings(kv.get(SETTINGS_KEY));
    const override = account && kv.get(tagKey());
    if (typeof override === 'boolean') result.clientTag = override;
    if (account) result.quickReaction = parseQuickReaction(kv.get(quickKey()));
    return result;
  };
  const signal = createSignal(read());
  const off = kv.onChanged((key) => {
    if (key === SETTINGS_KEY || (account && (key === tagKey() || key === quickKey())))
      signal.set(read());
  });
  return {
    ...signal,
    setAccount(next: string): void {
      if (account === next) return;
      account = next;
      signal.set(read());
    },
    patch(p: Partial<Settings>): void {
      const { clientTag, quickReaction, ...devicePatch } = p;
      if (account && typeof clientTag === 'boolean') kv.set(tagKey(), clientTag);
      // Per account only: a signed-out reader has nothing to react with.
      if (account && quickReaction !== undefined) {
        const quick = parseQuickReaction(quickReaction);
        if (quick) kv.set(quickKey(), quick);
        else kv.remove(quickKey());
      }
      const device = parseSettings({
        ...parseSettings(kv.get(SETTINGS_KEY)),
        ...devicePatch,
        ...(!account && typeof clientTag === 'boolean' ? { clientTag } : {}),
      });
      const diff = Object.entries(device).filter(
        ([k, v]) => v !== DEFAULT_SETTINGS[k as SettingKey],
      );
      if ((!account && quickReaction === undefined) || Object.keys(devicePatch).length)
        kv.set(SETTINGS_KEY, Object.fromEntries(diff));
      signal.set(read());
    },
    dispose: off,
  } satisfies Signal<Settings> & {
    setAccount(account: string): void;
    patch(p: Partial<Settings>): void;
    dispose(): void;
  };
}
export type SettingsStore = ReturnType<typeof createSettings>;

/** Mounted animation and quick reaction controls update in place. */
export function subscribeDrawingSettings(store: SettingsStore, draw: () => void): () => void {
  const signature = (s: Settings): string => {
    const {
      autoplayAnimatedImages: _,
      quickReaction,
      jjEscape,
      soundOn,
      soundVolume,
      soundTimeline,
      soundNotify,
      soundMine,
      ...rest
    } = s;
    return JSON.stringify(rest);
  };
  let previous = signature(store.get());
  return store.subscribe((s) => {
    const next = signature(s);
    if (next === previous) return;
    previous = next;
    draw();
  });
}
