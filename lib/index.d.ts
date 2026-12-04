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
export interface ClientOptions {
  relays: readonly string[];
  storage?: Storage;
  signer?: Signer;
  onStorageError?(error: Error): void;
}
export interface SubscribeOptions {
  onEvent(event: NostrEvent): void;
  onEose?(): void;
  onError?(error: Error): void;
}
export interface Subscription {
  readonly ready: Promise<void>;
  close(): void;
}
export interface QueryOptions {
  /** Maximum total time, in milliseconds, including startup. Default 10000. */
  timeout?: number;
}
export interface RelayResult {
  url: string;
  ok: boolean;
  message: string;
}
export interface PublishResult {
  id: string;
  relays: RelayResult[];
}
export interface Client {
  readonly ready: Promise<void>;
  subscribe(filters: Filter | readonly Filter[], options: SubscribeOptions): Subscription;
  query(filters: Filter | readonly Filter[], options?: QueryOptions): Promise<NostrEvent[]>;
  publish(event: NostrEvent | EventTemplate): Promise<PublishResult>;
  setRelays(relays: readonly string[]): Promise<void>;
  close(): Promise<void>;
}
export function createClient(options: ClientOptions): Client;
