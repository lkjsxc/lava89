import type { CustomFeed } from '../engine/protocol.ts';
import { kv } from '../shared/storage.ts';
import type { Has } from './custom-feed-form.ts';

export type CustomTab = {
  id: string;
  title: string;
  customFeed: CustomFeed;
  address?: string;
  identifier?: string;
  publishedBy?: string;
  has?: Has;
};
export type CustomTabState = Partial<CustomTab> & {
  editing?: boolean;
  imported?: boolean;
  ref?: string;
};
const STORAGE = 'custom-tabs';
const LIMIT = 64;
const HIDDEN_LIMIT = 100;
const CHANGED = 'lkjstr:custom-tabs';
type Library = { tabs: readonly CustomTab[]; hidden: readonly string[] };

const library = (): Library => {
  const saved = kv.get(STORAGE) as Partial<Library> | undefined;
  return {
    tabs: Array.isArray(saved?.tabs) ? saved.tabs : [],
    hidden: Array.isArray(saved?.hidden) ? saved.hidden : [],
  };
};

export const customTabs = (): readonly CustomTab[] => library().tabs;

export const publishedIdentity = (tab: CustomTab): string | undefined =>
  tab.publishedBy && tab.identifier !== undefined
    ? `31890:${tab.publishedBy}:${tab.identifier}`
    : undefined;

export function visiblePublishedTabs(tabs: readonly CustomTab[]): readonly CustomTab[] {
  const current = library();
  const hidden = new Set([...current.hidden, ...current.tabs.map(publishedIdentity)]);
  return tabs.filter((tab) => !hidden.has(publishedIdentity(tab)));
}

function write(value: Library): boolean {
  if (!kv.durably(STORAGE, value)) return false;
  globalThis.dispatchEvent(new Event(CHANGED));
  return true;
}

export function saveCustomTab(tab: CustomTab): boolean {
  const { tabs, hidden } = library();
  if (!tabs.some(({ id }) => id === tab.id) && tabs.length >= LIMIT) return false;
  return write({
    tabs: [tab, ...tabs.filter(({ id }) => id !== tab.id)],
    hidden: hidden.filter((key) => key !== publishedIdentity(tab)),
  });
}

export function dropCustomTab(tab: CustomTab): boolean {
  const { tabs, hidden } = library();
  const key = publishedIdentity(tab);
  return write({
    tabs: tabs.filter(({ id }) => id !== tab.id),
    hidden: key ? [key, ...hidden.filter((old) => old !== key)].slice(0, HIDDEN_LIMIT) : hidden,
  });
}

export function restoreCustomTab(tab: CustomTab, wasSaved: boolean): boolean {
  if (wasSaved) return customTabs().some(({ id }) => id === tab.id) || saveCustomTab(tab);
  const { tabs, hidden } = library();
  return write({ tabs, hidden: hidden.filter((key) => key !== publishedIdentity(tab)) });
}

export function watchCustomTabs(update: () => void): () => void {
  globalThis.addEventListener(CHANGED, update);
  const off = kv.onChanged((key) => {
    if (key === STORAGE) update();
  });
  return () => {
    off();
    globalThis.removeEventListener(CHANGED, update);
  };
}
