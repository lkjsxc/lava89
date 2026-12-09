// @vitest-environment node

import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { modelBase, models } from '../src/shared/translation-models.ts';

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
  for (const { path, bytes, sha256 } of Object.values(models).flat()) {
    const asset = { path, bytes, sha256 };
    const previous = requested.get(path);
    // The runtime is shared by both directions; all references must agree.
    if (previous) expect(previous).toEqual(asset);
    requested.set(path, asset);
  }
  expect(modelBase).toBe(hosted.source);
  expect(sorted([...requested.values()])).toEqual(sorted(hosted.files));
});
