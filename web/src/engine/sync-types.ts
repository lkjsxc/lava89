import type { Signal } from '../shared/signal.ts';
import type { SyncOperation, SyncRecord } from './protocol.ts';
export type SyncReply = { status: string; records: readonly SyncRecord[] };
export type SyncMode =
  | 'local'
  | 'extension'
  | 'loading'
  | 'signed-out'
  | 'opt-out'
  | 'extension-opt-out'
  | 'locked'
  | 'unsupported-signer';
export type SyncStatus = {
  account: string;
  state:
    | 'disabled'
    | 'syncing'
    | 'synced'
    | 'unsupported-signer'
    | 'consent-denied'
    | 'no-write-relays'
    | 'error';
  reason?: string;
  lastSyncedAt?: number;
  reads: number;
  writes: number;
  pending: number;
};
export type Proposed = (revision: Pick<SyncRecord, 'at' | 'id'>) => boolean | Promise<boolean>;
export type SyncClient = {
  readonly status: Signal<SyncStatus>;
  session(account: string, mode: SyncMode): void;
  request(account: string, operation: SyncOperation, proposed?: Proposed): Promise<SyncReply>;
  cancel(): void;
  retry(): void;
  onRetry(fn: () => void): () => void;
};
