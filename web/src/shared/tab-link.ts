// Only portable public fields are copied; the Worker owns validation on open.
import type { Filter } from '../views/filter-bar.ts';
import { LAVA89_ORIGIN } from './nostr-link.ts';

export type PublicTabKind =
  | 'global'
  | 'their-home'
  | 'hashtag'
  | 'search'
  | 'relay'
  | 'following'
  | 'followers'
  | 'channel';
export type TabLinkState = {
  pubkey?: string;
  tag?: string;
  relay?: string;
  id?: string;
  at?: number;
  text?: string;
  filter?: Filter;
  unsupportedFilters?: boolean;
};
export type TabLink = { kind: PublicTabKind; state: TabLinkState };
export const isPublicTab = (kind: string): kind is PublicTabKind =>
  [
    'global',
    'their-home',
    'hashtag',
    'search',
    'relay',
    'following',
    'followers',
    'channel',
  ].includes(kind);
const hex = (s: string | undefined): s is string => /^[a-f0-9]{64}$/.test(s ?? '');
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

export function tabShareLink(
  kind: string,
  state: TabLinkState,
  account: string,
): string | undefined {
  const view = kind === 'home' ? 'their-home' : kind;
  if (!isPublicTab(view)) return;
  const params = new URLSearchParams();
  if (view === 'their-home' || view === 'following' || view === 'followers') {
    const person = kind === 'home' ? account : state.pubkey;
    if (!hex(person)) return;
    params.set('person', person);
    if (kind === 'their-home' && Number.isSafeInteger(state.at) && state.at! >= 0)
      params.set('at', String(state.at));
  } else if (view === 'hashtag') {
    if (!bounded(state.tag, 512) || /\s/u.test(state.tag)) return;
    params.set('tag', state.tag);
  } else if (view === 'relay') {
    if (!state.relay || !publicRelay(state.relay)) return;
    params.set('relay', state.relay);
  } else if (view === 'channel') {
    if (!hex(state.id)) return;
    params.set('id', state.id);
  }
  if (['global', 'their-home', 'hashtag', 'search', 'relay'].includes(view)) {
    const f = state.filter ?? {};
    const q = view === 'search' ? state.text : f.text;
    if (q) params.set('q', q);
    if (f.replies === false) params.set('replies', '0');
    if (f.reposts === false) params.set('reposts', '0');
    if (f.media) params.set('media', f.media);
    if (f.start) params.set('start', f.start);
    if (f.end) params.set('end', f.end);
    for (const name of f.people ?? []) params.append('from', name);
  }
  const path = `/t/${view}${params.size ? `?${params}` : ''}`;
  return path.length <= 8192 ? LAVA89_ORIGIN + path : undefined;
}

/** Worker reply, not a browser URL or a saved layout. */
export function tabLinkResult(json: string | undefined): TabLink | undefined {
  try {
    const value = JSON.parse(json ?? '') as TabLink;
    if (isPublicTab(value.kind) && value.state && typeof value.state === 'object') return value;
  } catch {
    return;
  }
}
