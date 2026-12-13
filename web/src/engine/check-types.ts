// Finite, direct Worker replies. Only retained positive relay observations cross this boundary.
export type CheckQuery = {
  readonly mode: 'cache-only' | 'resolve-https';
  readonly target:
    | { readonly k: 'reference'; readonly value: string }
    | { readonly k: 'eventId'; readonly id: string }
    | { readonly k: 'pubkey'; readonly pubkey: string }
    | { readonly k: 'nip05'; readonly name: string; readonly expectedPubkey?: string }
    | { readonly k: 'lightningAddress'; readonly address: string };
};

export type CheckError =
  | {
      readonly k:
        | 'invalid'
        | 'ambiguous'
        | 'unsupported'
        | 'too-large'
        | 'busy'
        | 'timeout'
        | 'fetch-blocked-or-network'
        | 'invalid-document'
        | 'mapping-mismatch'
        | 'cancelled'
        | 'account-unavailable';
    }
  | { readonly k: 'http-status'; readonly status: number };

export type PublicReference =
  | { readonly k: 'event'; readonly id: string }
  | { readonly k: 'key'; readonly pubkey: string }
  | {
      readonly k: 'coordinate';
      readonly kind: number;
      readonly pubkey: string;
      readonly identifier: string;
    };

export type EventEvidence = {
  readonly availability: 'held' | 'not-retained' | 'deleted-or-expired';
  readonly event: {
    readonly id: string;
    readonly pubkey: string;
    readonly kind: number;
    /** Signed event timestamp in seconds. */
    readonly createdAt: number;
  } | null;
  readonly observations: readonly { readonly relay: string }[];
  readonly coverage: 'retained-positive-only';
};

export type EvidenceStatus =
  | { readonly k: 'cached-unaged' | 'fresh' | 'unavailable' }
  | { readonly k: 'failure'; readonly reason: CheckError };

export type NameEvidence = {
  readonly mapping: string | null;
  readonly claim: 'matches-current-profile' | 'mismatch' | 'unavailable' | 'not-requested';
  readonly status: EvidenceStatus;
  readonly observedAtMs: number | null;
};

type Capability = 'yes' | 'no' | 'unknown';
export type PayEvidence = {
  readonly status: EvidenceStatus;
  readonly pay: Capability;
  readonly zap: Capability;
  readonly minMsat: number | null;
  readonly maxMsat: number | null;
  readonly nostrPubkey: string | null;
  readonly observedAtMs: number | null;
};

export type CheckState = {
  readonly sequence: number;
  readonly terminal: boolean;
  readonly observedAtMs: number;
  readonly outcome:
    | { readonly k: 'pending' }
    | { readonly k: 'rejected'; readonly reason: CheckError }
    | { readonly k: 'restricted' }
    | {
        readonly k: 'reference';
        readonly reference: PublicReference;
        readonly evidence: EventEvidence;
      }
    | { readonly k: 'nip05'; readonly binding: NameEvidence }
    | { readonly k: 'lightning'; readonly pay: PayEvidence };
};
