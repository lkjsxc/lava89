import { decompress } from 'fzstd';
import { type ModelAsset, models, runtime } from './translation-models.ts';
import { modelBase, type OfflinePair, offlinePairs } from './translation-pairs.ts';
import type { ModelStore } from './translation-store.ts';
import type { DownloadPlan, StoredModels } from './translation-worker-protocol.ts';

// At most one current payload for each pinned direction and role, plus the shared runtime.
const key = (pair: OfflinePair, asset: ModelAsset): string =>
  `${asset.role === 'wasm' ? 'runtime' : pair}/${asset.role}`;

/** Every file a route needs, each with the direction it is kept under: the runtime once, then each step's own. */
export const routeAssets = (route: readonly OfflinePair[]): [OfflinePair, ModelAsset][] => {
  const [first] = route;
  if (!first) return [];
  return [
    [first, runtime],
    ...route.flatMap((pair) =>
      models[pair].map((asset): [OfflinePair, ModelAsset] => [pair, asset]),
    ),
  ];
};

const has = (cache: ModelStore, pair: OfflinePair, asset: ModelAsset): Promise<boolean> =>
  cache.has(key(pair, asset), asset.digest);

export async function downloadPlan(
  cache: ModelStore,
  route: readonly OfflinePair[],
): Promise<DownloadPlan> {
  let cachedBytes = 0;
  let downloadBytes = 0;
  for (const [pair, asset] of routeAssets(route)) {
    if (await has(cache, pair, asset)) cachedBytes += asset.bytes;
    else downloadBytes += asset.bytes;
  }
  return { cachedBytes, downloadBytes };
}

/** The room the kept files take, the shared runtime counted once, and the plan of each direction with a file of its
 *  own here. Reads no payload. */
export async function storedModels(cache: ModelStore): Promise<StoredModels> {
  const stored: StoredModels = { bytes: 0, pairs: {} };
  if (await has(cache, 'en>ja', runtime)) stored.bytes += runtime.unpackedBytes;
  for (const pair of offlinePairs) {
    let kept = 0;
    for (const asset of models[pair])
      if (await has(cache, pair, asset)) kept += asset.unpackedBytes;
    if (kept) stored.pairs[pair] = await downloadPlan(cache, [pair]);
    stored.bytes += kept;
  }
  return stored;
}

async function verified(bytes: ArrayBuffer, asset: ModelAsset): Promise<boolean> {
  if (bytes.byteLength !== asset.unpackedBytes) return false;
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return (
    Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('') ===
    asset.digest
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
  const saved = await cache.get(key(pair, asset), asset.digest);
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
  const served = await read(response, asset.bytes, progress);
  // Into a buffer of the pinned size, so a wrong file cannot unpack without end.
  let bytes = served;
  if (asset.path.endsWith('.zst')) {
    bytes = new ArrayBuffer(asset.unpackedBytes);
    decompress(new Uint8Array(served), new Uint8Array(bytes));
  }
  if (!(await verified(bytes, asset))) throw new Error('model response digest mismatch');
  await cache.put(key(pair, asset), asset.digest, bytes);
  return bytes;
}
