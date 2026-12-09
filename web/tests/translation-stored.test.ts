// Settings' "on this device" figure: the runtime both directions share is counted once, and no payload is read.
import { describe, expect, it, vi } from 'vitest';
import { storedModels } from '../src/shared/translation-cache.ts';
import { models } from '../src/shared/translation-models.ts';
import type { ModelStore } from '../src/shared/translation-store.ts';

describe('stored translation models', () => {
  it('counts the shared runtime once and plans each direction', async () => {
    const held = new Set(['runtime/wasm', 'ja>en/model']);
    const cache = {
      has: async (key: string) => held.has(key),
      get: vi.fn(),
      put: vi.fn(),
      delete: vi.fn(),
    } satisfies ModelStore;
    const [runtime, model] = models['ja>en'];
    const stored = await storedModels(cache);
    expect(stored.bytes).toBe((runtime?.bytes ?? 0) + (model?.bytes ?? 0));
    expect(stored.pairs['ja>en'].cachedBytes).toBe(stored.bytes);
    expect(stored.pairs['en>ja'].cachedBytes).toBe(runtime?.bytes);
    expect(cache.get).not.toHaveBeenCalled();
  });
});
