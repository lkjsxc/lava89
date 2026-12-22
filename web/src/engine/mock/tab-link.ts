import { bundledNappletId } from '../../napplets/napplet-tab-target.ts';
import {
  hex,
  isFilteredTab,
  isOwnTab,
  isPublicTab,
  type PortableFilter,
  publicAddress,
  publicPointer,
  publicRelay,
  type TabLinkState,
} from '../../shared/tab-link.ts';

const validText = (s: string, n: number): boolean =>
  !!s && new TextEncoder().encode(s).length <= n && !/[\p{Cc}]/u.test(s);
const validDate = (s: string): boolean => {
  if (!/^\d{4}-\d\d-\d\d$/.test(s) || Number(s.slice(0, 4)) < 100) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === s;
};
const period = (value: string): string | number | undefined =>
  validDate(value)
    ? value
    : /^\d+$/.test(value) && Number(value) <= 253402300799
      ? Number(value)
      : undefined;

function required(kind: string): string[] {
  if (['their-home', 'following', 'followers'].includes(kind)) return ['person', 'ref'];
  if (kind === 'profile') return ['person', 'ref'];
  if (kind === 'hashtag') return ['tag'];
  if (kind === 'relay') return ['relay'];
  if (kind === 'channel') return ['id'];
  if (kind === 'thread') return ['id', 'ref'];
  if (kind === 'rhythm') return ['person'];
  if (kind === 'stream') return ['address'];
  if (kind === 'calendar-event' || kind === 'follow-pack') return ['address', 'ref'];
  if (kind === 'custom') return ['ref'];
  if (kind === 'napplet') return ['bundle'];
  return [];
}
export function mockTabLink(ref: string): { ok: boolean; id?: string } {
  const fail = { ok: false };
  if (new TextEncoder().encode(ref).length > 8192 || !ref.startsWith('/t/') || ref.includes('#'))
    return fail;
  const sep = ref.indexOf('?');
  const kind = ref.slice(3, sep < 0 ? undefined : sep);
  // The Worker still accepts the published All relays address.
  if (kind === 'relays') return { ok: true, id: JSON.stringify({ kind, state: {} }) };
  if (!isPublicTab(kind)) return fail;
  if (isOwnTab(kind)) return { ok: true, id: JSON.stringify({ kind, state: {} }) };
  const query = new URLSearchParams(sep < 0 ? '' : ref.slice(sep + 1));
  const targets = required(kind);
  const state: TabLinkState = {};
  const filter: PortableFilter = {};
  const seen = new Set<string>();
  let target = false;
  for (const [key, value] of query) {
    if (key !== 'author' && seen.has(key)) {
      if (targets.includes(key)) return fail;
      state.unsupportedFilters = true;
      continue;
    }
    seen.add(key);
    if (targets.includes(key)) {
      if (target) return fail;
      target = true;
      if (key === 'person' || key === 'id') {
        if (!hex(value)) return fail;
        state[key === 'person' ? 'pubkey' : 'id'] = value;
      } else if (key === 'tag') {
        if (!validText(value, 512) || /\s/u.test(value)) return fail;
        state.tag = value;
      } else if (key === 'ref') {
        if (!publicPointer(kind, value)) return fail;
        state.ref = value;
      } else if (key === 'address') {
        if (!publicAddress(kind, value)) return fail;
        state[kind === 'stream' ? 'id' : kind === 'calendar-event' ? 'ref' : 'address'] = value;
      } else if (key === 'bundle') {
        if (!bundledNappletId(value)) return fail;
        state.id = value;
      } else {
        if (!publicRelay(value)) return fail;
        state.relay = new URL(value).href;
      }
      continue;
    }
    if (key === 'at' && kind === 'their-home') {
      if (!/^\d+$/.test(value) || Number(value) > 253402300799999) return fail;
      state.at = Number(value);
      continue;
    }
    if (key === 'show' && kind === 'profile') {
      if (
        ['posts', 'replies', 'reposts', 'reactions', 'media', 'articles', 'lists', 'all'].includes(
          value,
        )
      )
        state.show = value;
      continue;
    }
    if (!isFilteredTab(kind)) continue;
    if (key === 'q' && validText(value, 2048)) {
      if (kind === 'search') state.text = value;
      else filter.text = value;
    } else if ((key === 'replies' || key === 'reposts') && (value === '0' || value === '1'))
      filter[key] = value === '1';
    else if (key === 'media' && (value === 'only' || value === 'none')) filter.media = value;
    else if (key === 'from' || key === 'to') {
      const edge = period(value);
      if (edge !== undefined) filter[key === 'from' ? 'start' : 'end'] = edge;
      else state.unsupportedFilters = true;
    } else if (key === 'author' && validText(value, 256) && (filter.people?.length ?? 0) < 32) {
      filter.people = [...new Set([...(filter.people ?? []), value])];
    } else state.unsupportedFilters = true;
  }
  if (targets.length && !target) return fail;
  if (Object.keys(filter).length) state.filter = { ...filter, open: true };
  return { ok: true, id: JSON.stringify({ kind, state }) };
}
