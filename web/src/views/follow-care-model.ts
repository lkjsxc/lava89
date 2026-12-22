// Follow care's read model (docs/design.md#follow-care): one finite recovery read assembled from its ordered
// updates. Evidence stays apart by source: this device's list, and each relay's signed copy. Nothing here is saved.
import type {
  FollowCareBase,
  FollowCareObservation,
  FollowCareOutcome,
  FollowCareProgress,
  FollowCareSnapshot,
  FollowCareState,
} from '../engine/protocol.ts';

/** One signed list as far as its chunks have arrived. `complete` once the last chunk came in order. */
export type CareList = FollowCareSnapshot & { readonly members: string[]; complete: boolean };
export type CareRelay = {
  readonly url: string;
  status: FollowCareObservation['status'];
  /** Not one of the reader's own relays. */
  outside?: boolean;
  list?: CareList;
};
export type CareRead = {
  readonly probe: boolean;
  /** Whose lists these are. Many clients list the owner too; nobody follows themselves again here. */
  account?: string;
  base?: FollowCareBase;
  /** This device's canonical list (the chunk with no relay). */
  device?: CareList;
  /** In the order the Worker first named them. */
  readonly relays: Map<string, CareRelay>;
  progress?: FollowCareProgress;
  outcome?: FollowCareOutcome;
  asOfMs?: number;
};

export const createRead = (probe: boolean): CareRead => ({ probe, relays: new Map() });

const relayOf = (read: CareRead, url: string): CareRelay => {
  let relay = read.relays.get(url);
  if (!relay) read.relays.set(url, (relay = { url, status: { kind: 'queued' } }));
  return relay;
};

/** Applies one in-sequence update (the client already dropped anything out of order or foreign). */
export function applyCare(read: CareRead, state: FollowCareState): void {
  const u = state.update;
  read.asOfMs ??= state.asOfMs;
  if (u.kind === 'started') {
    read.account = u.account;
    read.base = u.cohortBase;
    read.progress = u.planned;
  } else if (u.kind === 'relayProgress') {
    const relay = relayOf(read, u.observation.relay);
    relay.status = u.observation.status;
    relay.outside = u.observation.outside;
  } else if (u.kind === 'recoveryChunk') {
    const owner = u.relay === null ? undefined : relayOf(read, u.relay);
    let list = owner ? owner.list : read.device;
    if (!list || list.id !== u.snapshot.id) {
      if (u.offset !== 0) return;
      list = { ...u.snapshot, members: [], complete: false };
      if (owner) owner.list = list;
      else read.device = list;
    }
    // Chunks come by offset through `last`; one out of place leaves the list incomplete, never patched.
    if (list.complete || u.offset !== list.members.length) return;
    list.members.push(...u.members);
    list.complete = u.last;
  } else if (u.kind === 'finished') {
    read.outcome = u.outcome;
    read.progress = u.progress;
  }
}

export const finished = (read: CareRead): boolean => read.outcome !== undefined;
/** The device list can be compared with: its base was held and every chunk arrived. */
export const deviceList = (read: CareRead): CareList | undefined =>
  read.base?.kind === 'held' && read.device?.complete ? read.device : undefined;

export type Comparison = 'same' | 'older' | 'newer' | 'tie';
export function compare(device: CareList, list: CareList): Comparison {
  if (list.id === device.id) return 'same';
  if (list.createdAtS === device.createdAtS) return 'tie';
  return list.createdAtS < device.createdAtS ? 'older' : 'newer';
}

/** A relay copy newer than this device's list, or signed in the same second with other content, as soon as its
 * first chunk names it. Following from here would replace that copy and lose what only it holds, so the tab offers
 * no one (and the Worker refuses the edit). */
export function newerCopy(read: CareRead): CareList | undefined {
  const device = deviceList(read);
  if (!device) return undefined;
  for (const relay of read.relays.values()) {
    const kind = relay.list && compare(device, relay.list);
    if (kind === 'newer' || kind === 'tie') return relay.list;
  }
  return undefined;
}

/** How many of `list`'s people are not in `device`, the owner aside. */
export function notIn(list: CareList, device: CareList, account?: string): number {
  const have = new Set([...device.members, account]);
  let n = 0;
  for (const key of list.members) if (!have.has(key)) n++;
  return n;
}

/** Someone in a relay's copy but not in this device's list: who could have been lost. */
export type Candidate = {
  readonly pubkey: string;
  /** Relay copies that name them. */
  readonly copies: number;
  /** The newest such copy, in seconds. */
  readonly newestS: number;
};

/** Every person only relay copies name, most copies first, then the newest copy, then key. Bounded by the
 * Worker's output (at most twenty relays, 4096 keys each). */
export function candidates(read: CareRead): Candidate[] {
  const device = deviceList(read);
  if (!device) return [];
  const have = new Set([...device.members, read.account]);
  const seen = new Map<string, { copies: number; newestS: number }>();
  for (const relay of read.relays.values()) {
    const list = relay.list;
    if (!list?.complete || list.id === device.id) continue;
    for (const pubkey of new Set(list.members)) {
      if (have.has(pubkey)) continue;
      const known = seen.get(pubkey);
      if (known) {
        known.copies++;
        known.newestS = Math.max(known.newestS, list.createdAtS);
      } else seen.set(pubkey, { copies: 1, newestS: list.createdAtS });
    }
  }
  return [...seen]
    .map(([pubkey, v]) => ({ pubkey, ...v }))
    .sort(
      (a, b) =>
        b.copies - a.copies ||
        b.newestS - a.newestS ||
        (a.pubkey < b.pubkey ? -1 : a.pubkey > b.pubkey ? 1 : 0),
    );
}

/** Relays the Worker did not ask, by reason, with the eligible ones beyond its twenty. Zero for a cache read. */
export function skipped(progress: FollowCareProgress | undefined) {
  const s = progress?.skipped;
  return {
    offline: s?.offline ?? 0,
    blocked: s?.blocked ?? 0,
    disabled: s?.disabled ?? 0,
    unconfigured: s?.unconfigured ?? 0,
    omitted: progress?.omitted ?? 0,
  };
}

/** Of the reader's own relays and of the others already open, how many were asked. The Worker asks its own first. */
export function asked(p: FollowCareProgress) {
  const s = skipped(p);
  const eligible = p.eligibleRelays - (p.outsideRelays ?? 0);
  const own = Math.min(p.sentFilters, eligible);
  return {
    own,
    total: eligible + s.offline + s.blocked + s.disabled,
    outside: p.sentFilters - own,
  };
}
