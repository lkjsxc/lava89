// Follow care in the mock (docs/engine-proposals/2026-12-14-follow-care.md): this device's list is the reader's
// follows; a probe hears four of the reader's relays settle differently: one has the same list, one an older copy
// with people since dropped, one none, one never answers. Timings leave the asking state on screen for shots.

import type { FollowCareProgress, FollowCareUpdate, FromEngine, ToEngine } from '../protocol.ts';
import type { Core } from './engine.ts';
import { mutedPerson } from './follow-packs.ts';
import { byHandle } from './people.ts';

const DAY_S = 86_400;
const DEVICE = 'c3'.repeat(32);
const OLDER = 'b7'.repeat(32);
const key = (handle: string): string => byHandle(handle).author.pubkey;
const progress = (
  sent: number,
  terminal: number,
  verified: number,
  outside = 0,
): FollowCareProgress => ({
  eligibleRelays: 4 + outside,
  skipped: { offline: 1, blocked: 1, disabled: 0, unconfigured: 3 },
  selectedRelays: 4 + outside,
  outsideRelays: outside,
  scheduledFilters: 4 + outside,
  sentFilters: sent,
  terminalFilters: terminal,
  verifiedFilters: verified,
  omitted: 0,
});
const NONE: FollowCareProgress = { ...progress(0, 0, 0), eligibleRelays: 0, selectedRelays: 0 };

export function createFollowCareMock(core: Core, post: (msg: FromEngine) => void) {
  let req: string | undefined;
  let timers: ReturnType<typeof setTimeout>[] = []; // bound: one request's steps
  const stop = (): void => {
    for (const timer of timers) clearTimeout(timer);
    timers = [];
    req = undefined;
  };
  return (msg: ToEngine): boolean => {
    if (msg.t === 'follow-care.cancel') {
      if (msg.req === req) stop();
      return true;
    }
    if (msg.t !== 'follow-care.start') return false;
    stop();
    const mine = msg.req;
    req = mine;
    const asOfMs = core.now();
    let sequence = 0;
    const send = (update: FollowCareUpdate): void => {
      if (req === mine)
        post({
          t: 'follow-care.state',
          ...{ req: mine, generation: '1', accountEpoch: '1', sequence: sequence++, asOfMs },
          update,
        });
    };
    const at = (ms: number, step: () => void): void => void timers.push(setTimeout(step, ms));
    const me = core.me();
    if (!me || msg.query.kind !== 'recovery') {
      const error = me ? 'unsupported' : 'accountUnavailable';
      send({ kind: 'finished', outcome: { kind: 'failed', error }, progress: NONE });
      return true;
    }
    // Relays open for other people's notes; the first still has the older copy.
    const others = Array.from(
      { length: core.followCare === 'many' ? 8 : 0 },
      (_, i) => `wss://outbox${i + 1}.example.com`,
    );
    const probe = msg.query.mode === 'probe';
    const nowS = Math.floor(asOfMs / 1000);
    const device = [...core.world.state.following];
    const older = [
      ...device.filter((k) => k !== key('devbot') && k !== key('akane')),
      ...['priya', 'yuki', 'hiroshi', 'marco'].map(key),
      // Strangers past the fixture's people, so the list turns pages; their profiles never arrive.
      ...(core.followCare === 'many'
        ? Array.from({ length: 60 }, (_, i) => `a${i.toString(16)}`.padStart(64, 'e'))
        : []),
    ].filter((k) => !mutedPerson(core.world, k)); // the Worker leaves muted people out
    // Another client's newer list, which this device never received.
    const newer = core.followCare === 'newer';
    const NEWER = 'd1'.repeat(32);
    const list = (id: string, createdAtS: number, members: string[], relay: string | null) =>
      send({
        kind: 'recoveryChunk',
        relay,
        offset: 0,
        members,
        last: true,
        snapshot: {
          id,
          createdAtS,
          distinctMembers: members.length,
          redacted: false,
          evidence: relay
            ? { kind: 'verifiedRelay', receivedAtMs: asOfMs }
            : { kind: 'canonicalCache' },
        },
      });
    const deviceAtS = nowS - 2 * DAY_S;
    send({
      kind: 'started',
      account: me,
      cohortBase: { kind: 'held', id: DEVICE, createdAtS: deviceAtS },
      planned: probe ? progress(0, 0, 0, others.length) : NONE,
    });
    list(DEVICE, deviceAtS, device, null);
    if (!probe) {
      send({ kind: 'finished', outcome: { kind: 'completeBounded' }, progress: NONE });
      return true;
    }
    const [same, old, empty, silent] = [
      'wss://relay.example.jp',
      'wss://nos.example.net',
      'wss://relay.fischer.example/reading-home-a',
      'wss://slow.example.org',
    ];
    const seen = (relay: string, kind: 'sent' | 'verifying' | 'eoseVerified' | 'eoseNoMatching') =>
      send({
        kind: 'relayProgress',
        observation: {
          relay,
          outside: others.includes(relay),
          status: { kind },
          snapshot:
            kind !== 'eoseVerified' ? null : relay !== same ? OLDER : newer ? NEWER : DEVICE,
          verifiedCount: kind === 'eoseVerified' ? 1 : 0,
        },
      });
    at(250, () => {
      for (const relay of [same, old, empty, silent, ...others]) seen(relay, 'sent');
    });
    at(900, () => (seen(same, 'eoseVerified'), seen(old, 'verifying')));
    at(1500, () => {
      seen(old, 'eoseVerified');
      seen(empty, 'eoseNoMatching');
      for (const relay of others)
        seen(relay, relay === others[0] ? 'eoseVerified' : 'eoseNoMatching');
    });
    at(4000, () => {
      send({
        kind: 'relayProgress',
        observation: {
          relay: silent,
          status: { kind: 'partial', reason: 'timeout' },
          snapshot: null,
          verifiedCount: 0,
        },
      });
      if (newer) list(NEWER, nowS - DAY_S, [...device, key('priya')], same);
      else list(DEVICE, deviceAtS, device, same);
      list(OLDER, nowS - 41 * DAY_S, older, old);
      if (others[0]) list(OLDER, nowS - 41 * DAY_S, older, others[0]);
      send({
        kind: 'finished',
        outcome: { kind: 'partial' },
        progress: progress(
          4 + others.length,
          4 + others.length,
          others.length ? 3 : 2,
          others.length,
        ),
      });
      req = undefined;
    });
    return true;
  };
}
