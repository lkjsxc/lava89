import type { OfflinePair } from './translation-models.ts';

export type DownloadPlan = { cachedBytes: number; downloadBytes: number };
/** What this device keeps: `bytes` counts the shared runtime once; `pairs` plans each direction. */
export type StoredModels = { bytes: number; pairs: Record<OfflinePair, DownloadPlan> };
export type OfflineResult =
  | { k: 'ready'; plan: DownloadPlan }
  | { k: 'consent'; plan: DownloadPlan }
  | { k: 'done'; text: string }
  | { k: 'stored'; stored: StoredModels }
  | { k: 'removed' }
  | { k: 'unsupported' | 'too-long' | 'cancelled' | 'failed' };

export type OfflineRequest =
  | { k: 'plan'; pair: OfflinePair }
  | { k: 'translate'; pair: OfflinePair; text: string; allowDownload: boolean }
  | { k: 'stored' }
  | { k: 'remove' };

export type OfflineMessage =
  | { k: 'result'; value: OfflineResult }
  | { k: 'progress'; loaded: number; total: number };

export const offlineInputLimit = 16_384;
