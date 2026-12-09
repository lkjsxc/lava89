// Mozilla Remote Settings release records. Keep each pair's vocabulary in source, target order.
export type ModelAsset = {
  readonly role: 'wasm' | 'model' | 'lex' | 'vocab' | 'srcvocab' | 'trgvocab';
  readonly bytes: number;
  readonly sha256: string;
  readonly path: string;
};
export type OfflinePair = 'ja>en' | 'en>ja';
declare const __OFFLINE_TRANSLATION_ASSET_BASE__: string;
export const modelBase =
  (typeof __OFFLINE_TRANSLATION_ASSET_BASE__ === 'string' && __OFFLINE_TRANSLATION_ASSET_BASE__) ||
  'https://firefox-settings-attachments.cdn.mozilla.net';
const runtime: ModelAsset = {
  role: 'wasm',
  bytes: 4_960_506,
  sha256: 'a3a89d9ad0a4ed8f27bf3e403701b23f5709816f6376438503f2fa5b0182c2dc',
  path: 'main-workspace/translations-wasm/05082c31-aee8-4249-9e01-c1865afd7520.wasm',
};
export const models: Record<OfflinePair, readonly ModelAsset[]> = {
  'ja>en': [
    runtime,
    {
      role: 'model',
      bytes: 43_977_787,
      sha256: '3a603e20bfe1be86071913f9e23ab5129075bc0a8490151020ac4821e4f17302',
      path: 'main-workspace/translations-models/2b066368-11b5-4cee-92e8-e6156b334f80.bin',
    },
    {
      role: 'lex',
      bytes: 9_348_172,
      sha256: '525f412f0d210536c2933c78ae395fa0bf2b5ee6cc5dda61ebc2e79410ebaee4',
      path: 'main-workspace/translations-models/4e6b3270-8a2f-491d-b717-f99749328622.bin',
    },
    {
      role: 'vocab',
      bytes: 1_443_222,
      sha256: '5cb217758bae05877bb3f0c2f612e4e7c1e4cb03c10db11f4a47098d7ae62919',
      path: 'main-workspace/translations-models/6f4898e3-ebaa-4a79-a1af-93a4f65b96fa.spm',
    },
  ],
  'en>ja': [
    runtime,
    {
      role: 'model',
      bytes: 43_849_787,
      sha256: '59ae659f9bb63e4f81f474fe3c03d3f4499434b5f9e779fab7c12a45f31fd562',
      path: 'main-workspace/translations-models/4e19636e-4644-4072-8a05-9ef695d4a3ae.bin',
    },
    {
      role: 'lex',
      bytes: 4_128_360,
      sha256: 'edfb7eb47b98a2689b804ab3614c31b24f1257aa54b1154da3d85e1ae8152d9f',
      path: 'main-workspace/translations-models/87258444-8fac-4d3c-a175-9275e9d10ffa.bin',
    },
    {
      role: 'srcvocab',
      bytes: 796_275,
      sha256: '970c98d174fc01e0339fbabbf45af36a4be3f26f819ec1a5ea1189f71e091889',
      path: 'main-workspace/translations-models/cdea5422-fe0d-4941-a653-ca090423e8f8.spm',
    },
    {
      role: 'trgvocab',
      bytes: 827_144,
      sha256: '3b3d9f8f3a034d98d0a476f1794fa79c01e4e98a967ceb6777a66ba2d03ec1e1',
      path: 'main-workspace/translations-models/5c1a663f-5736-4100-b681-c6737fe79cb5.spm',
    },
  ],
};

export function offlinePair(from: string, to: string): OfflinePair | undefined {
  const primary = (tag: string) => tag.toLowerCase().split(/[-_]/, 1)[0];
  const pair = `${primary(from)}>${primary(to)}`;
  return pair === 'ja>en' || pair === 'en>ja' ? pair : undefined;
}

/** Languages the downloadable models translate into `to` (its primary tag). */
export const offlineSources = (to: string): string[] =>
  (Object.keys(models) as OfflinePair[])
    .map((pair) => pair.split('>'))
    .filter(([, target]) => target === to.toLowerCase().split(/[-_]/, 1)[0])
    .map(([source = '']) => source);

/** Whether the models come from Mozilla's servers or from lava89's own site (a same-origin build). */
export const modelsFromMozilla = !modelBase.startsWith('/');

/** Every stored payload once: the shared runtime under `runtime/`, each direction's files under its pair. */
export const storedAssets = (): [OfflinePair, ModelAsset][] => {
  const seen = new Set<string>();
  return (Object.keys(models) as OfflinePair[]).flatMap((pair) =>
    models[pair]
      .filter((asset) => {
        const id = asset.role === 'wasm' ? asset.sha256 : `${pair}/${asset.role}`;
        return !seen.has(id) && Boolean(seen.add(id));
      })
      .map((asset): [OfflinePair, ModelAsset] => [pair, asset]),
  );
};
