// @vitest-environment node

import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { models, runtime } from '../src/shared/translation-models.ts';
import { modelBase, offlinePairs, offlineRoute } from '../src/shared/translation-pairs.ts';

// The GitOps services/lkjstr/translation-assets.json manifest is authoritative
// for hosted bytes. The checked-in copy makes the comparison available in CI.
// Set LAVA89_TRANSLATION_ASSETS to the live GitOps manifest when refreshing it.
const manifest = new URL('./fixtures/translation-assets.json', import.meta.url);

type Asset = { path: string; bytes: number; sha256: string };
const sorted = (assets: Asset[]) => [...assets].sort((a, b) => a.path.localeCompare(b.path));

it('requests exactly the assets in the hosting manifest', () => {
  const hosted = JSON.parse(
    readFileSync(process.env.LAVA89_TRANSLATION_ASSETS ?? manifest, 'utf8'),
  ) as { source: string; files: Asset[] };
  const requested = new Map<string, Asset>();
  for (const { path, bytes, sha256 } of [runtime, ...Object.values(models).flat()]) {
    const asset = { path, bytes, sha256 };
    const previous = requested.get(path);
    if (previous) expect(previous).toEqual(asset);
    requested.set(path, asset);
  }
  expect(modelBase).toBe(hosted.source);
  expect(sorted([...requested.values()])).toEqual(sorted(hosted.files));
});

it('has a whole model for every direction it offers', () => {
  for (const pair of offlinePairs) {
    const roles = models[pair].map((asset) => asset.role).sort();
    expect([
      ['lex', 'model', 'vocab'],
      ['lex', 'model', 'srcvocab', 'trgvocab'],
    ]).toContainEqual(roles);
  }
});

it('goes through English between two other languages, and only over models that exist', () => {
  expect(offlineRoute('es-MX', 'en-US')).toEqual(['es>en']);
  expect(offlineRoute('en', 'ja')).toEqual(['en>ja']);
  expect(offlineRoute('ko', 'ja')).toEqual(['ko>en', 'en>ja']);
  expect(offlineRoute('zh-TW', 'en')).toEqual(['zh-Hant>en']);
  expect(offlineRoute('zh-Hans', 'en')).toEqual(['zh>en']);
  expect(offlineRoute('hi', 'ja')).toBeUndefined();
  expect(offlineRoute('ja', 'fr')).toBeUndefined();
  expect(offlineRoute('ja-JP', 'ja')).toBeUndefined();
});
