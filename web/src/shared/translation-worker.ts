import { noteLanguage } from './note-language.ts';
import { downloadPlan, modelBytes, routeAssets, storedModels } from './translation-cache.ts';
import { translateWords } from './translation-keep.ts';
import { type ModelAsset, models } from './translation-models.ts';
import type { OfflinePair } from './translation-pairs.ts';
import {
  type AlignedBytes,
  alignModel,
  infer,
  openBergamot,
  openService,
} from './translation-runtime.ts';
import { type ModelStore, modelCacheName, openModelStore } from './translation-store.ts';
import {
  type OfflineMessage,
  type OfflineRequest,
  type OfflineResult,
  offlineInputLimit,
} from './translation-worker-protocol.ts';

const send = (value: OfflineMessage): void => postMessage(value);

type Locked = Exclude<OfflineRequest, { k: 'detect' }>;
async function operate(request: Locked): Promise<OfflineResult> {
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
  request: Exclude<Locked, { k: 'remove' | 'stored' }>,
): Promise<OfflineResult> {
  if (!request.route.length || request.route.some((pair) => !models[pair]))
    return { k: 'unsupported' };
  const { route } = request;
  const plan = await downloadPlan(cache, route);
  if (request.k === 'plan') return { k: 'ready', plan };
  const { text, allowDownload } = request;
  if (text.length > offlineInputLimit) return { k: 'too-long' };
  if (!text.trim()) return { k: 'done', text };
  if (plan.downloadBytes && !allowDownload) return { k: 'consent', plan };
  const assets = routeAssets(route);
  const total = assets.reduce((sum, [, asset]) => sum + asset.bytes, 0);
  let loaded = 0;
  let reported = 0;
  const progress = (bytes: number): void => {
    const next = loaded + bytes;
    if (next < total && next - reported < total / 100) return;
    reported = next;
    send({ k: 'progress', loaded: next, total });
  };
  const supply = async (pair: OfflinePair, asset: ModelAsset) => {
    const bytes = await modelBytes(cache, pair, asset, allowDownload, progress);
    if (bytes) {
      if (loaded + asset.bytes > reported) progress(asset.bytes);
      loaded += asset.bytes;
    }
    return bytes;
  };
  // An agreed download gets every file before any translating, so its progress is one run from 0 to 100%. Only the
  // step at work is held in memory: the next one is read from the device when its turn comes.
  if (plan.downloadBytes) for (const [pair, asset] of assets) await supply(pair, asset);
  const lacking = async (): Promise<OfflineResult> => ({
    k: 'consent',
    plan: await downloadPlan(cache, route),
  });
  const stored = (pair: OfflinePair, asset: ModelAsset) =>
    modelBytes(cache, pair, asset, false, () => {});
  const [first] = assets;
  const wasm = first && (await stored(...first));
  if (!wasm) return lacking();
  const runtime = await openBergamot(wasm);
  const service = openService(runtime);
  let missing = false;
  const words = await translateWords(text, async (said) => {
    let step = said;
    for (const pair of route) {
      const aligned = new Map<ModelAsset['role'], AlignedBytes>();
      for (const file of models[pair]) {
        const bytes = await stored(pair, file);
        if (!bytes) {
          missing = true;
          return undefined;
        }
        aligned.set(file.role, alignModel(runtime, file.role, bytes));
      }
      const [from = '', to = ''] = pair.split('>');
      step = infer(runtime, service, from, to, step, aligned);
    }
    return step;
  });
  if (missing) return lacking();
  // A model can answer nothing at all; a blank translation would look finished.
  if (words === undefined) return { k: 'failed' };
  return { k: 'done', text: words };
}

addEventListener(
  'message',
  ({ data }: MessageEvent<OfflineRequest>) => {
    if (data.k === 'detect')
      return send({ k: 'result', value: { k: 'language', tag: noteLanguage(data.text) } });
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
