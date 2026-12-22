// The Follow care tab mounted against a scripted Follow care client and a scripted `people` source.
import { vi } from 'vitest';
import type { FollowCareLoss } from '../src/engine/client-follow-care.ts';
import type {
  FollowCareProgress,
  FollowCareQuery,
  FollowCareState,
  FollowCareUpdate,
  PatchOp,
  Row,
} from '../src/engine/protocol.ts';
import { mountFollowCare } from '../src/views/follow-care.ts';
import { PUBKEY, vaultEnv } from './vault-ui-fixture.ts';

type Handlers = { rows(rows: readonly Row[]): void; patch(ops: readonly PatchOp[]): void };
export const person = (pubkey: string) => ({
  kind: 'person' as const,
  key: pubkey,
  author: {
    pubkey,
    name: `n-${pubkey.slice(0, 1)}`,
    npub: `npub-${pubkey.slice(0, 1)}`,
    profileId: 'p',
  },
  about: '',
  followed: false,
  followsYou: false,
  self: false,
});
export const k = (c: string): string => c.repeat(64);
export const DEVICE = k('d');
export const OLD = k('e');
export const DAY = 86_400;
export const progress = (extra: Partial<FollowCareProgress> = {}): FollowCareProgress => ({
  eligibleRelays: 3,
  skipped: { offline: 1, blocked: 1, disabled: 0, unconfigured: 9 },
  selectedRelays: 3,
  scheduledFilters: 3,
  sentFilters: 3,
  terminalFilters: 3,
  verifiedFilters: 2,
  omitted: 0,
  ...extra,
});
export const ZERO = progress({
  eligibleRelays: 0,
  selectedRelays: 0,
  sentFilters: 0,
  skipped: { offline: 0, blocked: 0, disabled: 0, unconfigured: 0 },
});
export const chunk = (
  relay: string | null,
  id: string,
  at: number,
  members: string[],
  offset = 0,
  last = true,
): FollowCareUpdate => ({
  kind: 'recoveryChunk',
  relay,
  offset,
  members,
  last,
  snapshot: {
    id,
    createdAtS: at,
    distinctMembers: members.length + offset,
    redacted: false,
    evidence: { kind: 'canonicalCache' },
  },
});
export const started = (base: 'held' | 'notRetained' = 'held'): FollowCareUpdate => ({
  kind: 'started',
  account: PUBKEY,
  cohortBase:
    base === 'held'
      ? { kind: 'held', id: DEVICE, createdAtS: 1000 * DAY }
      : { kind: 'notRetained' },
  planned: progress(),
});
export const seen = (
  relay: string,
  kind: 'sent' | 'eoseVerified' | 'eoseNoMatching',
): FollowCareUpdate => ({
  kind: 'relayProgress',
  observation: { relay, status: { kind }, snapshot: null, verifiedCount: 0 },
});
export const DEVICE_KEYS = [k('1'), k('2'), k('3')];
export const OLD_KEYS = [k('1'), k('4'), k('5')];

export function setup(version = 33) {
  vi.useFakeTimers();
  const x = vaultEnv({}, version);
  const queries: FollowCareQuery[] = [];
  const closes: ReturnType<typeof vi.fn>[] = [];
  let receive: (s: FollowCareState) => void = () => {};
  let lost: (r: FollowCareLoss) => void = () => {};
  let sequence = 0;
  const start = vi.fn((query: FollowCareQuery, r: typeof receive, l: typeof lost) => {
    queries.push(query);
    [receive, lost, sequence] = [r, l, 0];
    const close = vi.fn();
    closes.push(close);
    return close;
  });
  const people: string[][] = [];
  const subs: { authors: string[]; handlers: Handlers; close: ReturnType<typeof vi.fn> }[] = [];
  const open = vi.fn((query: { authors?: string[] }, handlers: Handlers) => {
    const authors = query.authors ?? [];
    people.push(authors);
    const close = vi.fn();
    subs.push({ authors, handlers, close });
    queueMicrotask(() => handlers.rows(authors.map(person) as unknown as readonly Row[]));
    return { id: 'p', near() {}, window() {}, visible() {}, close };
  });
  Object.assign(x.env.engine, { followCare: { start }, open });
  const unmount = mountFollowCare(x.el, x.env);
  const push = (...updates: FollowCareUpdate[]): void => {
    for (const update of updates)
      receive({
        t: 'follow-care.state',
        req: 'r',
        generation: '1',
        accountEpoch: '1',
        sequence: sequence++,
        asOfMs: 0,
        update,
      });
  };
  const text = (sel: string): string => x.el.querySelector(sel)?.textContent ?? '';
  const press = (f: string): void =>
    x.el.querySelector<HTMLButtonElement>(`[data-f="${f}"]`)!.click();
  return {
    ...x,
    queries,
    closes,
    people,
    subs,
    unmount,
    push,
    text,
    press,
    lose: (r: FollowCareLoss) => lost(r),
  };
}
