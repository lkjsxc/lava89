// Wire mirror of lava89-core engine/wire/follow_care.rs. IDs are lowercase hex.
type Mode = 'cacheOnly' | 'probe';
export type FollowCareQuery =
  | { readonly kind: 'recovery'; readonly mode: Mode }
  | {
      readonly kind: 'dormancy';
      readonly mode: Mode;
      readonly offset: number;
      readonly count: number;
      readonly expectedBase: string;
    }
  | {
      readonly kind: 'history';
      readonly mode: 'inspect' | 'captureLocal' | 'probeAndCaptureLocal';
      readonly offset: number;
      readonly count: number;
    };

export type FollowCareInput =
  | { readonly t: 'follow-care.start'; readonly req: string; readonly query: FollowCareQuery }
  | { readonly t: 'follow-care.cancel'; readonly req: string };

export type FollowCareReason =
  | 'timeout'
  | 'capacity'
  | 'closed'
  | 'rateLimited'
  | 'malformed'
  | 'invalidSignature'
  | 'deletedOrExpired'
  | 'oversize'
  | 'queueLoss'
  | 'excessRows'
  | 'policyChanged';
export type FollowCareBase =
  | { readonly kind: 'held'; readonly id: string; readonly createdAtS: number }
  | { readonly kind: 'notRetained' }
  | { readonly kind: 'rejected'; readonly reason: FollowCareReason };
export type FollowCareSnapshot = {
  readonly id: string;
  readonly createdAtS: number;
  readonly distinctMembers: number;
  readonly evidence:
    | { readonly kind: 'canonicalCache' }
    | { readonly kind: 'verifiedRelay'; readonly receivedAtMs: number };
  readonly redacted: boolean;
};
export type FollowCareObservation = {
  readonly relay: string;
  /** 39: not among the reader's relay settings. */
  readonly outside?: boolean;
  readonly status:
    | { readonly kind: 'queued' | 'sent' | 'verifying' | 'eoseVerified' | 'eoseNoMatching' }
    | { readonly kind: 'partial'; readonly reason: FollowCareReason };
  readonly snapshot: string | null;
  readonly verifiedCount: number;
};
export type FollowCareProgress = {
  readonly eligibleRelays: number;
  readonly skipped: {
    readonly offline: number;
    readonly blocked: number;
    readonly disabled: number;
    readonly unconfigured: number;
  };
  readonly selectedRelays: number;
  /** 39: of the eligible, open relays outside the reader's settings; asked after the reader's own. */
  readonly outsideRelays?: number;
  readonly scheduledFilters: number;
  readonly sentFilters: number;
  readonly terminalFilters: number;
  readonly verifiedFilters: number;
  readonly omitted: number;
};
export type FollowCareOutcome =
  | { readonly kind: 'completeBounded' | 'partial' | 'cancelled' }
  | {
      readonly kind: 'failed';
      readonly error:
        | 'invalid'
        | 'busy'
        | 'accountUnavailable'
        | 'unsupported'
        | 'restricted'
        | 'tooLarge';
    };

export type FollowCareUpdate =
  | { readonly kind: 'revoked' }
  | {
      readonly kind: 'started';
      readonly account: string;
      readonly cohortBase: FollowCareBase;
      readonly planned: FollowCareProgress;
    }
  | {
      readonly kind: 'recoveryChunk';
      readonly relay: string | null;
      readonly snapshot: FollowCareSnapshot;
      readonly offset: number;
      readonly members: readonly string[];
      readonly last: boolean;
    }
  | { readonly kind: 'relayProgress'; readonly observation: FollowCareObservation }
  | {
      readonly kind: 'finished';
      readonly outcome: FollowCareOutcome;
      readonly progress: FollowCareProgress;
    };
export type FollowCareState = {
  readonly t: 'follow-care.state';
  readonly req: string;
  readonly generation: string;
  readonly accountEpoch: string;
  readonly sequence: number;
  readonly asOfMs: number;
  readonly update: FollowCareUpdate;
};
