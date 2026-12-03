import { isPublicTab, publicRelay, type TabLinkState } from '../../shared/tab-link.ts';
import type { Filter } from '../../views/filter-bar.ts';

const validText = (s: string, n: number): boolean =>
  !!s && new TextEncoder().encode(s).length <= n && !/[\p{Cc}]/u.test(s);
const validDate = (s: string): boolean => {
  if (!/^\d{4}-\d\d-\d\d$/.test(s) || Number(s.slice(0, 4)) < 100) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === s;
};
export function mockTabLink(ref: string): { ok: boolean; id?: string } {
  const fail = { ok: false };
  if (new TextEncoder().encode(ref).length > 8192 || !ref.startsWith('/t/') || ref.includes('#'))
    return fail;
  const sep = ref.indexOf('?');
  const kind = ref.slice(3, sep < 0 ? undefined : sep);
  if (!isPublicTab(kind)) return fail;
  const query = new URLSearchParams(sep < 0 ? '' : ref.slice(sep + 1));
  const target =
    kind === 'their-home' || kind === 'following' || kind === 'followers'
      ? 'person'
      : kind === 'hashtag'
        ? 'tag'
        : kind === 'relay'
          ? 'relay'
          : kind === 'channel'
            ? 'id'
            : undefined;
  const state: TabLinkState = {};
  const filter: Filter = {};
  const filtered = ['global', 'their-home', 'hashtag', 'search', 'relay'].includes(kind);
  const seen = new Set<string>();
  for (const [key, value] of query) {
    if (key !== 'from' && seen.has(key)) {
      if (key === target) return fail;
      state.unsupportedFilters = true;
      continue;
    }
    seen.add(key);
    if (key === target) {
      if (key === 'person' || key === 'id') {
        if (!/^[a-f0-9]{64}$/.test(value)) return fail;
        state[key === 'person' ? 'pubkey' : 'id'] = value;
      } else if (key === 'tag') {
        if (!validText(value, 512) || /\s/u.test(value)) return fail;
        state.tag = value;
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
    if (!filtered) state.unsupportedFilters = true;
    else if (key === 'q' && validText(value, 2048)) {
      if (kind === 'search') state.text = value;
      else filter.text = value;
    } else if ((key === 'replies' || key === 'reposts') && (value === '0' || value === '1'))
      filter[key] = value === '1';
    else if (key === 'media' && (value === 'only' || value === 'none')) filter.media = value;
    else if ((key === 'start' || key === 'end') && validDate(value)) filter[key] = value;
    else if (key === 'from' && validText(value, 256) && (filter.people?.length ?? 0) < 32) {
      filter.people = [...new Set([...(filter.people ?? []), value])];
    } else state.unsupportedFilters = true;
  }
  if (target && !seen.has(target)) return fail;
  if (Object.keys(filter).length) state.filter = { ...filter, open: true };
  return { ok: true, id: JSON.stringify({ kind, state }) };
}
