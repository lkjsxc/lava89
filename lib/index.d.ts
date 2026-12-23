export interface UnsignedEvent {
  pubkey: string;
  created_at: number;
  kind: number;
  tags: string[][];
  content: string;
}
export interface NostrEvent extends UnsignedEvent {
  id: string;
  sig: string;
}
export type EventTemplate = Omit<UnsignedEvent, 'pubkey'> & { pubkey?: string };
export type Filter = {
  ids?: readonly string[];
  authors?: readonly string[];
  kinds?: readonly number[];
  since?: number;
  until?: number;
  limit?: number;
  search?: string;
} & { [key: `#${string}`]: readonly string[] | undefined };
export interface Signer {
  getPublicKey(): Promise<string>;
  signEvent(event: UnsignedEvent): Promise<NostrEvent>;
}
export type Storage = 'memory' | { namespace: string };
/** Per-client budgets. All fields are optional positive integers except verificationBytes, which may be zero. */
export interface ClientBudgets {
  verificationBytes?: number;
  cacheBytes?: number;
  snapshotBytes?: number;
  maxRestoreEvents?: number;
  subscriptionBytes?: number;
  dedupBytes?: number;
  declineBytes?: number;
  publicationBytes?: number;
  queryBytes?: number;
  maxRelays?: number;
  maxPending?: number;
}
export interface ClientOptions {
  budgets?: ClientBudgets;
  relays: readonly string[];
  storage?: Storage;
  signer?: Signer;
  /** Explicit NIP-42 identity for auth-required reads and same-author writes. */
  auth?: {
    pubkey: string;
    /** Resolve null to decline this relay for this client. Canceled results are ignored. */
    signEvent(event: UnsignedEvent, options?: { signal: AbortSignal }): Promise<NostrEvent | null>;
  };
  onStorageError?(error: Error): void;
}
export interface SubscribeOptions {
  onEvent(event: NostrEvent): void;
  /** Called once: when every relay finished its stored events (complete) or after eoseTimeout (not complete). Live events continue either way. */
  onEose?(info: { complete: boolean }): void;
  onError?(error: Error): void;
  /** Milliseconds to wait for silent relays before onEose. Default 5000. Infinity waits for every relay. */
  eoseTimeout?: number;
}
export interface Subscription {
  readonly ready: Promise<void>;
  close(): void;
}
export interface QueryOptions {
  /** Maximum total time, in milliseconds, including startup. Default 5000. */
  timeout?: number;
  /** Stop after this many unique verified events, including cached events. */
  maxEvents?: number;
}
export type DetailedQueryOptions = QueryOptions;
export type QueryRelayResult = {
  url: string;
  /** Untrusted relay text for display only. */
  reason?: string;
} & (
  | { status: 'eose'; cause?: never }
  | { status: 'truncated'; cause: 'page-full' | 'event-cap' }
  | { status: 'disconnected'; cause: 'connection-lost' | 'reconfigured' }
  | { status: 'timeout'; cause: 'no-answer' | 'auth-pending' }
  | { status: 'closed'; cause: 'auth-required' | 'auth-declined' | 'auth-failed' | 'auth-timeout' | 'auth-rejected' | 'refused' }
);
export interface QueryResult {
  events: NostrEvent[];
  relays: QueryRelayResult[];
}
export interface RelayResult {
  url: string;
  ok: boolean;
  message: string;
}
export interface PublishOptions {
  /** Milliseconds to wait for relay answers after signing. Default 10000, maximum 300000. */
  timeout?: number;
  /** Called once per relay, as soon as that relay answers or the timeout passes. */
  onResult?(result: RelayResult): void;
}
export interface PublishResult {
  id: string;
  relays: RelayResult[];
}
export interface Client {
  readonly ready: Promise<void>;
  subscribe(filters: Filter | readonly Filter[], options: SubscribeOptions): Subscription;
  query(filters: Filter | readonly Filter[], options?: QueryOptions): Promise<NostrEvent[]>;
  queryDetailed(filters: Filter | readonly Filter[], options?: DetailedQueryOptions): Promise<QueryResult>;
  /** When the signer declines or fails, rejects with an Error whose `code` is 'signer-failed' and `cause` is the original value. */
  publish(event: NostrEvent | EventTemplate, options?: PublishOptions): Promise<PublishResult>;
  setRelays(relays: readonly string[]): Promise<void>;
  close(): Promise<void>;
}
export function createClient(options: ClientOptions): Client;
