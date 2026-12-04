// Device-only, bounded receipts of successful UI actions. Never persist payloads or private list targets.
import { kv } from '../shared/storage.ts';
import type { ActResult } from './client-api.ts';
import type { Action } from './protocol.ts';

export type ActivityVerb =
  | 'post'
  | 'reply'
  | 'reaction'
  | 'repost'
  | 'zap'
  | 'followList'
  | 'pinList'
  | 'follow'
  | 'unfollow'
  | 'mute'
  | 'unmute'
  | 'privateMute'
  | 'pin'
  | 'unpin'
  | 'list'
  | 'napplet';
export type ActivityReceipt = {
  readonly verb: ActivityVerb;
  readonly at: number;
  readonly event?: string;
  readonly pubkey?: string;
  readonly target?: string;
  readonly napplet?: string;
};
const hex = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const prefix = 'my-activity:';
const listeners = new Set<() => void>();
const verbs = new Set([
  'post',
  'reply',
  'reaction',
  'repost',
  'zap',
  'followList',
  'pinList',
  'follow',
  'unfollow',
  'mute',
  'unmute',
  'privateMute',
  'pin',
  'unpin',
  'list',
  'napplet',
]);
export function localActivity(account: string): ActivityReceipt[] {
  if (!hex(account)) return [];
  const value = kv.get(prefix + account);
  if (!Array.isArray(value)) return [];
  return value
    .filter((r): r is ActivityReceipt => !!r && verbs.has(r.verb) && Number.isFinite(r.at))
    .slice(0, 200);
}
export function recordActivity(account: string, receipt: ActivityReceipt): void {
  if (!hex(account)) return;
  const key = prefix + account;
  const row: ActivityReceipt = {
    verb: receipt.verb,
    at: receipt.at,
    ...(hex(receipt.event) ? { event: receipt.event } : {}),
    ...(receipt.verb !== 'privateMute' && hex(receipt.pubkey) ? { pubkey: receipt.pubkey } : {}),
    ...(receipt.verb !== 'privateMute' && hex(receipt.target) ? { target: receipt.target } : {}),
    ...(receipt.verb === 'napplet' && typeof receipt.napplet === 'string'
      ? { napplet: receipt.napplet.slice(0, 512) }
      : {}),
  };
  const previous = localActivity(account);
  if (row.event && previous.some((r) => r.event === row.event)) return;
  kv.set(key, [row, ...previous].slice(0, 200));
  for (const old of kv
    .keys(prefix)
    .filter((k) => k !== key)
    .slice(31))
    kv.remove(old);
  for (const listener of listeners) listener();
}
export function watchActivity(draw: () => void): () => void {
  listeners.add(draw);
  const off = kv.onChanged((key) => {
    if (key.startsWith(prefix)) draw();
  });
  return () => {
    listeners.delete(draw);
    off();
  };
}
export function recordSuccessfulAction(action: Action, result: ActResult): void {
  if (!result.ok) return;
  if (action.a === 'account.remove') {
    kv.remove(prefix + action.pubkey);
    for (const listener of listeners) listener();
    return;
  }
  if (!('as' in action)) return;
  const base = { at: Date.now(), event: result.id };
  const put = (receipt: Omit<ActivityReceipt, 'at' | 'event'>): void =>
    recordActivity(action.as, { ...base, ...receipt });
  switch (action.a) {
    case 'follow':
      return put({ verb: action.on ? 'follow' : 'unfollow', pubkey: action.pubkey });
    case 'mute':
      if (action.visibility !== 'public') return put({ verb: 'privateMute' });
      return put({
        verb: action.on ? 'mute' : 'unmute',
        ...(action.target.k === 'person' ? { pubkey: action.target.pubkey } : {}),
      });
    case 'mute.edit':
      return put({
        verb: action.edits.some((e) => e.visibility !== 'public') ? 'privateMute' : 'mute',
      });
    case 'pin':
      return put({ verb: action.on ? 'pin' : 'unpin', target: action.id });
    case 'emoji.edit':
    case 'channel.join':
    case 'bookmark':
    case 'relays.save':
    case 'servers.save':
    case 'petname.set':
      return put({ verb: 'list' });
  }
}
