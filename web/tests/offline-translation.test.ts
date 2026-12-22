// @vitest-environment node
import { getEventListeners } from 'node:events';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createOfflineTranslator } from '../src/shared/offline-translator.ts';
import { downloadPlan, modelBytes } from '../src/shared/translation-cache.ts';
import { models } from '../src/shared/translation-models.ts';
import type { ModelStore } from '../src/shared/translation-store.ts';
import type { OfflineMessage } from '../src/shared/translation-worker-protocol.ts';

vi.mock('../src/shared/translation-models.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/shared/translation-models.ts')>();
  return {
    ...real,
    runtime: { ...real.runtime, bytes: 0, unpackedBytes: 0 },
    models: {
      ...real.models,
      'ja>en': [
        {
          role: 'model',
          bytes: 3,
          unpackedBytes: 3,
          path: 'verified.bin',
          digest: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
        },
      ],
    },
  };
});

afterEach(() => vi.unstubAllGlobals());

function cacheFixture(): ModelStore {
  const stored = new Map<string, { digest: string; bytes: ArrayBuffer }>();
  return {
    has: async (key, digest) => stored.get(key)?.digest === digest,
    get: async (key, digest) => {
      const row = stored.get(key);
      return row?.digest === digest ? row.bytes : undefined;
    },
    put: async (key, digest, bytes) => {
      stored.set(key, { digest, bytes });
    },
    delete: async (key) => {
      stored.delete(key);
    },
  };
}

describe('Bergamot model cache', () => {
  const model = models['ja>en'][0]!;
  const plan = (cache: ModelStore) => downloadPlan(cache, ['ja>en']);
  const load = (cache: ModelStore, allow: boolean) =>
    modelBytes(cache, 'ja>en', model, allow, () => {});

  it('reports missing bytes without fetching, then retains verified bytes for offline use', async () => {
    const cache = cacheFixture();
    const fetch = vi.fn(async () => new Response('abc'));
    vi.stubGlobal('fetch', fetch);
    expect(await plan(cache)).toEqual({ cachedBytes: 0, downloadBytes: 3 });
    expect(await load(cache, false)).toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
    expect(new TextDecoder().decode(await load(cache, true))).toBe('abc');
    expect(fetch).toHaveBeenCalledWith(
      'https://firefox-settings-attachments.cdn.mozilla.net/verified.bin',
      expect.objectContaining({
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
      }),
    );
    expect(await plan(cache)).toEqual({ cachedBytes: 3, downloadBytes: 0 });
    fetch.mockClear();
    expect(new TextDecoder().decode(await load(cache, false))).toBe('abc');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('refuses bad or oversized downloads and requires consent to repair corrupt cached bytes', async () => {
    const cache = cacheFixture();
    const fetch = vi.fn(async () => new Response('abcd'));
    vi.stubGlobal('fetch', fetch);
    await expect(load(cache, true)).rejects.toThrow('exceeds pinned size');
    fetch.mockImplementation(async () => new Response('abd'));
    await expect(load(cache, true)).rejects.toThrow('digest mismatch');
    expect(await plan(cache)).toEqual({ cachedBytes: 0, downloadBytes: 3 });

    await cache.put('ja>en/model', model.digest, new TextEncoder().encode('abd').buffer);
    fetch.mockClear();
    expect(await load(cache, false)).toBeUndefined();
    expect(await plan(cache)).toEqual({ cachedBytes: 0, downloadBytes: 3 });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('Bergamot Worker transport', () => {
  function workerFixture() {
    const worker = {
      onmessage: (_message: { data: OfflineMessage }) => {},
      onerror: () => {},
      postMessage: vi.fn(),
      terminate: vi.fn(),
    };
    const start = vi.fn(() => worker as unknown as Worker);
    vi.stubGlobal('Worker', start);
    vi.stubGlobal('navigator', { locks: {} });
    return { worker, start, translator: createOfflineTranslator(start) };
  }

  it.each(['done', 'failed'])(
    'releases abort listeners on %s for shared and fresh signals',
    async (status) => {
      const { worker, translator } = workerFixture();
      for (const shared of [true, false]) {
        const controller = new AbortController();
        for (let i = 0; i < 8; i++) {
          const signal = (shared ? controller : new AbortController()).signal;
          const result = translator.translate('x', 'ja', 'en', { signal });
          await Promise.resolve();
          if (status === 'failed') worker.onerror();
          else worker.onmessage({ data: { k: 'result', value: { k: 'done', text: 'x' } } });
          expect((await result).k).toBe(status);
          expect(getEventListeners(signal, 'abort')).toHaveLength(0);
        }
      }
    },
  );

  it('preserves cancellation when abort follows a result in the same turn', async () => {
    const { worker, translator } = workerFixture();
    const controller = new AbortController();
    const result = translator.translate('x', 'ja', 'en', { signal: controller.signal });
    await Promise.resolve();
    worker.onmessage({ data: { k: 'result', value: { k: 'done', text: 'x' } } });
    controller.abort();
    expect(await result).toEqual({ k: 'cancelled' });
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0);
  });

  it('cancels pre-aborted and newly aborted queued jobs before the owner finishes', async () => {
    const { worker, start, translator } = workerFixture();
    const owner = translator.translate('x', 'ja', 'en');
    await Promise.resolve();
    const pre = new AbortController();
    pre.abort();
    const queued = new AbortController();
    const results: string[] = [];
    const early = translator
      .translate('x', 'ja', 'en', { signal: pre.signal })
      .then((value) => results.push(value.k));
    const first = translator.translate('x', 'en', 'ja');
    const stopped = translator
      .translate('x', 'ja', 'en', { signal: queued.signal })
      .then((value) => results.push(value.k));
    const second = translator.translate('x', 'ja', 'en');
    queued.abort();
    await nextTurn();
    const beforeOwner = [...results];
    const startedBeforeOwner = start.mock.calls.length;
    const finish = () =>
      worker.onmessage({ data: { k: 'result', value: { k: 'done', text: 'x' } } });
    finish();
    await owner;
    await nextTurn();
    expect(worker.postMessage).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ route: ['en>ja'] }),
    );
    finish();
    await first;
    await nextTurn();
    expect(worker.postMessage).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({ route: ['ja>en'] }),
    );
    finish();
    await Promise.all([early, stopped, second]);
    expect(beforeOwner).toEqual(['cancelled', 'cancelled']);
    expect(startedBeforeOwner).toBe(1);
    expect(start).toHaveBeenCalledTimes(3);
    expect(worker.terminate).toHaveBeenCalledTimes(3);
  });

  it('leaves the Worker dormant for disabled builds, unsupported directions and oversized input', async () => {
    const { start, translator } = workerFixture();
    expect(await createOfflineTranslator(undefined).translate('text', 'ja', 'en')).toEqual({
      k: 'unsupported',
    });
    expect(await translator.translate('text', 'hi', 'en')).toEqual({ k: 'unsupported' });
    expect(await translator.translate('x'.repeat(16_385), 'ja', 'en')).toEqual({ k: 'too-long' });
    expect(start).not.toHaveBeenCalled();
  });

  it('passes authorization only for an explicit request and releases the Worker on response or cancellation', async () => {
    const { worker, start, translator } = workerFixture();
    const first = translator.translate('text', 'ja-JP', 'en-US');
    await vi.waitFor(() =>
      expect(worker.postMessage).toHaveBeenLastCalledWith({
        k: 'translate',
        route: ['ja>en'],
        text: 'text',
        allowDownload: false,
      }),
    );
    // A second request waits for the first instead of being refused.
    const removal = translator.remove();
    await Promise.resolve();
    expect(start).toHaveBeenCalledTimes(1);
    const value = { k: 'consent', plan: { cachedBytes: 0, downloadBytes: 3 } } as const;
    worker.onmessage({ data: { k: 'result', value } });
    expect(await first).toEqual(value);
    await vi.waitFor(() => expect(worker.postMessage).toHaveBeenLastCalledWith({ k: 'remove' }));
    worker.onmessage({ data: { k: 'result', value: { k: 'removed' } } });
    expect(await removal).toEqual({ k: 'removed' });

    const controller = new AbortController();
    const onProgress = vi.fn();
    const next = translator.translate('text', 'ja', 'en', {
      allowDownload: true,
      signal: controller.signal,
      onProgress,
    });
    await vi.waitFor(() =>
      expect(worker.postMessage).toHaveBeenLastCalledWith(
        expect.objectContaining({ allowDownload: true }),
      ),
    );
    worker.onmessage({ data: { k: 'progress', loaded: 2, total: 3 } });
    expect(onProgress).toHaveBeenCalledWith(2, 3);
    controller.abort();
    expect(await next).toEqual({ k: 'cancelled' });
    expect(worker.terminate).toHaveBeenCalledTimes(3);
  });

  it('answers a request cancelled while it waits at once, without starting a Worker for it', async () => {
    const { worker, start, translator } = workerFixture();
    const first = translator.translate('text', 'ja', 'en');
    const controller = new AbortController();
    const waiting = translator.translate('text', 'ja', 'en', { signal: controller.signal });
    controller.abort();
    expect(await waiting).toEqual({ k: 'cancelled' });
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    worker.onmessage({ data: { k: 'result', value: { k: 'done', text: 'ok' } } });
    expect(await first).toEqual({ k: 'done', text: 'ok' });
    await Promise.resolve();
    expect(start).toHaveBeenCalledTimes(1);
  });
});
