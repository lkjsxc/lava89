// Mozilla Remote Settings release records. Keep each pair's vocabulary in source, target order.
import { modelList } from './translation-model-list.ts';
import { type OfflinePair, offlinePairs } from './translation-pairs.ts';

export type ModelAsset = {
  readonly role: 'wasm' | 'model' | 'lex' | 'vocab' | 'srcvocab' | 'trgvocab';
  readonly path: string;
  /** The file as served, which is what a reader downloads. */
  readonly bytes: number;
  readonly sha256: string;
  /** The file unpacked, which is what the device keeps and the runtime reads. */
  readonly unpackedBytes: number;
  readonly digest: string;
};
const runtimeDigest = 'a3a89d9ad0a4ed8f27bf3e403701b23f5709816f6376438503f2fa5b0182c2dc';
export const runtime: ModelAsset = {
  role: 'wasm',
  path: 'main-workspace/translations-wasm/05082c31-aee8-4249-9e01-c1865afd7520.wasm',
  bytes: 4_960_506,
  sha256: runtimeDigest,
  unpackedBytes: 4_960_506,
  digest: runtimeDigest,
};

const files = modelList
  .trim()
  .split('\n')
  .map((line) => {
    const [pair = '', role = '', bytes, sha256 = '', unpacked, digest = '', name] = line.split(' ');
    const asset: ModelAsset = {
      role: role as ModelAsset['role'],
      path: `main-workspace/translations-models-v2/${name}.zst`,
      bytes: Number(bytes),
      sha256,
      unpackedBytes: Number(unpacked),
      digest,
    };
    return { pair: pair.replace('zh-Hans', 'zh'), asset };
  });

/** Each direction's own files, without the runtime they share. */
export const models = Object.fromEntries(
  offlinePairs.map((pair) => [pair, files.filter((f) => f.pair === pair).map((f) => f.asset)]),
) as unknown as Record<OfflinePair, readonly ModelAsset[]>;
