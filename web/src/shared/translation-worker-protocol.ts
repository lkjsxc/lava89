import type { OfflinePair } from './translation-models.ts';

export type DownloadPlan = { cachedBytes: number; downloadBytes: number };
export type OfflineResult =
  | { k: 'ready'; plan: DownloadPlan }
  | { k: 'consent'; plan: DownloadPlan }
  | { k: 'done'; text: string }
  | { k: 'removed' }
  | { k: 'unsupported' | 'busy' | 'too-long' | 'cancelled' | 'failed' };

export type OfflineRequest =
  | { k: 'plan'; pair: OfflinePair }
  | { k: 'translate'; pair: OfflinePair; text: string; allowDownload: boolean }
  | { k: 'remove' };

export type OfflineMessage =
  | { k: 'result'; value: OfflineResult }
  | { k: 'progress'; loaded: number; total: number };

export const offlineInputLimit = 16_384;
