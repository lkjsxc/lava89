import type { OfflinePair } from './translation-pairs.ts';

/** In bytes as downloaded; the files take more room once unpacked. */
export type DownloadPlan = { cachedBytes: number; downloadBytes: number };
/** What this device keeps: `bytes` is the room taken, the shared runtime once; `pairs` plans each direction. */
export type StoredModels = { bytes: number; pairs: Partial<Record<OfflinePair, DownloadPlan>> };
export type OfflineResult =
  | { k: 'ready'; plan: DownloadPlan }
  | { k: 'consent'; plan: DownloadPlan }
  | { k: 'done'; text: string }
  | { k: 'stored'; stored: StoredModels }
  | { k: 'removed' }
  | { k: 'language'; tag: string | undefined }
  | { k: 'unsupported' | 'too-long' | 'cancelled' | 'failed' };

export type OfflineRequest =
  | { k: 'plan'; route: OfflinePair[] }
  | { k: 'detect'; text: string }
  | { k: 'translate'; route: OfflinePair[]; text: string; allowDownload: boolean }
  | { k: 'stored' }
  | { k: 'remove' };

export type OfflineMessage =
  | { k: 'result'; value: OfflineResult }
  | { k: 'progress'; loaded: number; total: number };

export const offlineInputLimit = 16_384;
