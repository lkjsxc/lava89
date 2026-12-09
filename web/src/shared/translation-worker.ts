import { downloadPlan, modelBytes, storedModels } from './translation-cache.ts';
import { type ModelAsset, models } from './translation-models.ts';
import { type AlignedBytes, alignModel, infer, openBergamot } from './translation-runtime.ts';
import { type ModelStore, modelCacheName, openModelStore } from './translation-store.ts';
import {
  type OfflineMessage,
  type OfflineRequest,
  type OfflineResult,
  offlineInputLimit,
} from './translation-worker-protocol.ts';

const send = (value: OfflineMessage): void => postMessage(value);

async function operate(request: OfflineRequest): Promise<OfflineResult> {
  const store = await openModelStore();
  try {
    if (request.k === 'remove') {
      await store.clear();
      return { k: 'removed' };
    }
    if (request.k === 'stored') return { k: 'stored', stored: await storedModels(store.cache) };
    return await translateOrPlan(store.cache, request);
  } finally {
    store.close();
  }
}

async function translateOrPlan(
  cache: ModelStore,
  request: Exclude<OfflineRequest, { k: 'remove' | 'stored' }>,
): Promise<OfflineResult> {
  const assets = models[request.pair];
  if (!assets) return { k: 'unsupported' };
  const plan = await downloadPlan(cache, request.pair);
  if (request.k === 'plan') return { k: 'ready', plan };
  const { text, allowDownload, pair } = request;
  if (text.length > offlineInputLimit) return { k: 'too-long' };
  if (!text.trim()) return { k: 'done', text };
  if (plan.downloadBytes && !allowDownload) return { k: 'consent', plan };
  const [wasm, ...files] = assets;
  if (!wasm) return { k: 'failed' };

  const total = assets.reduce((sum, asset) => sum + asset.bytes, 0);
  let loaded = 0;
  let reported = 0;
  const progress = (bytes: number): void => {
    const next = loaded + bytes;
    if (next < total && next - reported < total / 100) return;
    reported = next;
    send({ k: 'progress', loaded: next, total });
  };
  const supply = async (asset: typeof wasm) => {
    const bytes = await modelBytes(cache, pair, asset, allowDownload, progress);
    if (bytes) {
      if (loaded + asset.bytes > reported) progress(asset.bytes);
      loaded += asset.bytes;
    }
    return bytes;
  };
  const runtimeBytes = await supply(wasm);
  if (!runtimeBytes) return { k: 'consent', plan: await downloadPlan(cache, pair) };
  const runtime = await openBergamot(runtimeBytes);
  const aligned = new Map<ModelAsset['role'], AlignedBytes>();
  for (const file of files) {
    const bytes = await supply(file);
    if (!bytes) return { k: 'consent', plan: await downloadPlan(cache, pair) };
    aligned.set(file.role, alignModel(runtime, file.role, bytes));
  }
  const [from = '', to = ''] = pair.split('>');
  return { k: 'done', text: infer(runtime, from, to, text, aligned) };
}

addEventListener(
  'message',
  ({ data }: MessageEvent<OfflineRequest>) => {
    // Serializes the WASM heap and cache operations across tabs. Worker termination releases the lock.
    void navigator.locks
      .request(modelCacheName, () => operate(data))
      .then(
        (value) => send({ k: 'result', value }),
        () => send({ k: 'result', value: { k: 'failed' } }),
      );
  },
  { once: true },
);
