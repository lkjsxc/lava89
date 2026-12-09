import {
  type ModelAsset,
  modelBase,
  models,
  type OfflinePair,
  storedAssets,
} from './translation-models.ts';
import type { ModelStore } from './translation-store.ts';
import type { DownloadPlan, StoredModels } from './translation-worker-protocol.ts';

// At most one current payload for each pinned direction and role, plus the shared runtime.
const key = (pair: OfflinePair, asset: ModelAsset): string =>
  `${asset.role === 'wasm' ? 'runtime' : pair}/${asset.role}`;

export async function downloadPlan(cache: ModelStore, pair: OfflinePair): Promise<DownloadPlan> {
  let cachedBytes = 0;
  let downloadBytes = 0;
  for (const asset of models[pair]) {
    if (await cache.has(key(pair, asset), asset.sha256)) cachedBytes += asset.bytes;
    else downloadBytes += asset.bytes;
  }
  return { cachedBytes, downloadBytes };
}

/** Each direction's plan and the bytes kept for both, the shared runtime counted once. Reads no payload. */
export async function storedModels(cache: ModelStore): Promise<StoredModels> {
  let bytes = 0;
  for (const [pair, asset] of storedAssets())
    if (await cache.has(key(pair, asset), asset.sha256)) bytes += asset.bytes;
  return {
    bytes,
    pairs: {
      'ja>en': await downloadPlan(cache, 'ja>en'),
      'en>ja': await downloadPlan(cache, 'en>ja'),
    },
  };
}

async function verified(bytes: ArrayBuffer, asset: ModelAsset): Promise<boolean> {
  if (bytes.byteLength !== asset.bytes) return false;
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return (
    Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('') ===
    asset.sha256
  );
}

async function read(
  response: Response,
  expected: number,
  progress: (loaded: number) => void,
): Promise<ArrayBuffer> {
  if (!response.ok || !response.body) throw new Error('model response failed');
  const bytes = new Uint8Array(expected);
  const reader = response.body.getReader();
  let offset = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (offset + value.length > expected) throw new Error('model response exceeds pinned size');
      bytes.set(value, offset);
      offset += value.length;
      progress(offset);
    }
    if (offset !== expected) throw new Error('model response is shorter than pinned size');
    return bytes.buffer;
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}

/** Cached bytes are verified too. The repair path uses the same explicit download authorization. */
export async function modelBytes(
  cache: ModelStore,
  pair: OfflinePair,
  asset: ModelAsset,
  download: boolean,
  progress: (loaded: number) => void,
): Promise<ArrayBuffer | undefined> {
  const saved = await cache.get(key(pair, asset), asset.sha256);
  if (saved) {
    if (await verified(saved, asset)) return saved;
    await cache.delete(key(pair, asset));
  }
  if (!download) return;
  const response = await fetch(`${modelBase}/${asset.path}`, {
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
  });
  const bytes = await read(response, asset.bytes, progress);
  if (!(await verified(bytes, asset))) throw new Error('model response digest mismatch');
  await cache.put(key(pair, asset), asset.sha256, bytes);
  return bytes;
}
