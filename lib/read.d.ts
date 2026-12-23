import type { Client as FullClient, ClientOptions as FullOptions, ClientBudgets as FullBudgets } from '../index.js';

export type { Filter, NostrEvent, QueryOptions, Storage, SubscribeOptions, Subscription } from '../index.js';
export type ClientBudgets = Omit<FullBudgets, 'declineBytes' | 'publicationBytes'>;
export type ClientOptions = Pick<FullOptions, 'relays' | 'storage' | 'onStorageError'> & {
  /** Set cacheBytes to zero for no event cache. Requires memory storage. */
  budgets?: ClientBudgets;
};
export type Client = Pick<FullClient, 'ready' | 'subscribe' | 'query' | 'setRelays' | 'close'>;
/** Use explicit ws:// or wss:// relay URLs. A subscription sends one REQ per relay. */
export function createClient(options: ClientOptions): Client;
