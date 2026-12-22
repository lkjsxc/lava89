// Settings' "on this device" figure: the runtime every direction shares is counted once, and no payload is read.
import { describe, expect, it, vi } from 'vitest';
import { downloadPlan, storedModels } from '../src/shared/translation-cache.ts';
import { models, runtime } from '../src/shared/translation-models.ts';
import type { ModelStore } from '../src/shared/translation-store.ts';

const model = models['ja>en'].find((asset) => asset.role === 'model')!;
const store = (...keys: string[]) => {
  const held = new Set(keys);
  return {
    has: async (key: string) => held.has(key),
    get: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  } satisfies ModelStore;
};

describe('stored translation models', () => {
  it('counts the room taken once and plans only the directions with a file here', async () => {
    const cache = store('runtime/wasm', 'ja>en/model');
    const stored = await storedModels(cache);
    expect(stored.bytes).toBe(runtime.unpackedBytes + model.unpackedBytes);
    expect(Object.keys(stored.pairs)).toEqual(['ja>en']);
    expect(stored.pairs['ja>en']?.cachedBytes).toBe(runtime.bytes + model.bytes);
    expect(cache.get).not.toHaveBeenCalled();
  });

  it('asks for only what a route through English still lacks', async () => {
    const own = (pair: 'es>en' | 'en>ja') =>
      models[pair].reduce((sum, asset) => sum + asset.bytes, 0);
    const kept = models['en>ja'].map((asset) => `en>ja/${asset.role}`);
    const plan = await downloadPlan(store('runtime/wasm', ...kept), ['es>en', 'en>ja']);
    expect(plan).toEqual({
      cachedBytes: runtime.bytes + own('en>ja'),
      downloadBytes: own('es>en'),
    });
  });
});
