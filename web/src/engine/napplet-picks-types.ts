import type { Millis, NappletManifest, Pubkey } from './protocol.ts';

/** One stable address (or immutable event ID), not one version or reaction. */
export type NappletPick = {
  readonly kind: 'napplet-pick';
  readonly key: string;
  readonly source: 'reacted' | 'followed-author';
  readonly manifest?: NappletManifest;
  readonly resolution: 'ready' | 'loading' | 'unavailable';
  /** Newest first, one entry per followed actor; bounded display sample. */
  readonly reactors: readonly { readonly pubkey: Pubkey; readonly at: Millis }[];
  /** Distinct followed actors in the bounded read, including those not in reactors. */
  readonly reactorCount: number;
  readonly lastReactionAt?: Millis;
};
