// Only portable public fields are copied; the Worker owns validation on open.
import { bundledNappletId } from '../napplets/napplet-tab-target.ts';
import type { Filter } from '../views/filter-bar.ts';
import { LAVA89_ORIGIN, pastedNostrLink } from './nostr-link.ts';

export type ShareCapability = 'public' | 'own' | 'native' | 'unsupported';
export const ownTabKinds = [
  'activity',
  'notifications',
  'bookmarks',
  'messages',
  'old-messages',
  'wallet',
  'profile-edit',
  'settings',
  'account',
  'login',
  'compose',
  'write',
  'articles',
  'media',
  'stats',
  'docs',
  'welcome',
  'emojis',
  'channels',
  'napplets',
  'live',
  'badges',
  'calendar',
  'check',
  'follow-care',
  'follow-packs',
  'my-activity',
  'trending',
  'zaps',
] as const;
const publicKinds = [
  'global',
  'their-home',
  'hashtag',
  'search',
  'relay',
  'following',
  'followers',
  'channel',
  'thread',
  'profile',
  'custom',
  'napplet',
  'rhythm',
  'stream',
  'calendar-event',
  'follow-pack',
] as const;
export type PublicTabKind = (typeof publicKinds)[number] | (typeof ownTabKinds)[number];
export type PortableFilter = Omit<Filter, 'start' | 'end'> & {
  start?: string | number;
  end?: string | number;
};
export const ALL_RELAYS = { page: 'relays' } as const;
export type TabLinkState = {
  page?: typeof ALL_RELAYS.page;
  pubkey?: string;
  tag?: string;
  relay?: string;
  id?: string;
  ref?: string;
  address?: string;
  at?: number;
  text?: string;
  show?: string;
  filter?: PortableFilter;
  unsupportedFilters?: boolean;
};
export type TabLink = { kind: PublicTabKind; state: TabLinkState };
export const isOwnTab = (kind: string): boolean =>
  (ownTabKinds as readonly string[]).includes(kind);
export const isPublicTab = (kind: string): kind is PublicTabKind =>
  (publicKinds as readonly string[]).includes(kind) || isOwnTab(kind);
export const isFilteredTab = (kind: string): boolean =>
  ['global', 'their-home', 'hashtag', 'search', 'relay', 'custom'].includes(kind);
export const hex = (s: string | undefined): s is string => /^[a-f0-9]{64}$/.test(s ?? '');
const bounded = (s: string | undefined, limit: number): s is string =>
  !!s && new TextEncoder().encode(s).length <= limit && !/[\p{Cc}]/u.test(s);

export function publicRelay(s: string | undefined): boolean {
  if (!bounded(s, 2048)) return false;
  try {
    const u = new URL(s);
    return (
      ['ws:', 'wss:'].includes(u.protocol) &&
      !!u.hostname &&
      !u.username &&
      !u.password &&
      !u.hash &&
      !u.search &&
      !s.includes('#') &&
      !s.includes('?')
    );
  } catch {
    return false;
  }
}

/** The kinds of event a tab about one of them shows. */
const ADDRESS_KINDS: Record<string, readonly string[]> = {
  stream: ['30311'],
  'calendar-event': ['31922', '31923'],
  'follow-pack': ['39089'],
};
/** A `kind:pubkey:d` coordinate this tab shows; the Worker checks the rest. */
export function publicAddress(kind: string, value: string | undefined): value is string {
  const [, k, author] = /^(\d+):([a-f0-9]{64}):/.exec(value ?? '') ?? [];
  return !!k && !!author && !!ADDRESS_KINDS[kind]?.includes(k) && bounded(value, 1024);
}

export function publicPointer(kind: string, value: string | undefined): boolean {
  const pointer = pastedNostrLink(value ?? '');
  if (!pointer || pointer.ref !== value) return false;
  if (['profile', 'their-home', 'following', 'followers'].includes(kind))
    return pointer.route === 'p';
  if (kind === 'custom' || ADDRESS_KINDS[kind]) return pointer.route === 'a';
  return pointer.route === 'n' || pointer.route === 'a';
}

export function tabShareLink(
  kind: string,
  state: TabLinkState,
  account: string,
): string | undefined {
  const view = kind === 'home' ? 'their-home' : kind;
  if (!isPublicTab(view)) return;
  // Keep the existing portable address for All relays.
  if (view === 'stats' && state.page === ALL_RELAYS.page) return `${LAVA89_ORIGIN}/t/relays`;
  const params = new URLSearchParams();
  if (view === 'their-home' || view === 'following' || view === 'followers' || view === 'profile') {
    const person = kind === 'home' ? account : state.pubkey;
    if (hex(person)) params.set('person', person);
    else if (kind !== 'home' && state.ref && publicPointer(view, state.ref))
      params.set('ref', state.ref);
    else return;
    if (kind === 'their-home' && Number.isSafeInteger(state.at) && state.at! >= 0)
      params.set('at', String(state.at));
  } else if (view === 'hashtag') {
    if (!bounded(state.tag, 512) || /\s/u.test(state.tag)) return;
    params.set('tag', state.tag);
  } else if (view === 'relay') {
    if (!state.relay || !publicRelay(state.relay)) return;
    params.set('relay', state.relay);
  } else if (view === 'channel' || view === 'thread') {
    if (hex(state.id)) params.set('id', state.id);
    else if (view === 'thread' && state.ref && publicPointer(view, state.ref))
      params.set('ref', state.ref);
    else return;
  } else if (view === 'rhythm') {
    if (!hex(state.pubkey)) return;
    params.set('person', state.pubkey);
  } else if (ADDRESS_KINDS[view]) {
    const address = [state.address, state.id, state.ref].find((s) => publicAddress(view, s));
    if (address) params.set('address', address);
    else if (view !== 'stream' && state.ref && publicPointer(view, state.ref))
      params.set('ref', state.ref);
    else return;
  } else if (view === 'custom') {
    const ref = state.address ?? state.ref;
    if (!ref || !publicPointer(view, ref)) return;
    params.set('ref', ref);
  } else if (view === 'napplet') {
    if (bundledNappletId(state.id)) params.set('bundle', state.id);
    else return; // loaded remote napplets provide a verified /open/ link in their native menu
  }
  if (
    view === 'profile' &&
    state.show &&
    ['posts', 'replies', 'reposts', 'reactions', 'media', 'articles', 'lists', 'all'].includes(
      state.show,
    )
  )
    params.set('show', state.show);
  if (isFilteredTab(view)) {
    const f = state.filter ?? {};
    const q = view === 'search' ? state.text : f.text;
    if (q) params.set('q', q);
    if (f.replies === false) params.set('replies', '0');
    if (f.reposts === false) params.set('reposts', '0');
    if (f.media) params.set('media', f.media);
    if (f.start !== undefined) params.set('from', String(f.start));
    if (f.end !== undefined) params.set('to', String(f.end));
    for (const name of f.people ?? []) params.append('author', name);
  }
  const path = `/t/${view}${params.size ? `?${params}` : ''}`;
  return path.length <= 8192 ? LAVA89_ORIGIN + path : undefined;
}

/** Worker reply, not a browser URL or a saved layout. */
export function tabLinkResult(json: string | undefined): TabLink | undefined {
  try {
    const value = JSON.parse(json ?? '') as { kind: string; state?: TabLinkState };
    if (value.kind === 'relays') return { kind: 'stats', state: ALL_RELAYS };
    if (isPublicTab(value.kind) && value.state && typeof value.state === 'object')
      return { kind: value.kind, state: value.state };
  } catch {
    return;
  }
}
