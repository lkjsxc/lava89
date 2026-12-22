import { offlineRoute } from './translation-pairs.ts';
import {
  type OfflineMessage,
  type OfflineRequest,
  type OfflineResult,
  offlineInputLimit,
} from './translation-worker-protocol.ts';

declare const __OFFLINE_TRANSLATION_URL__: string;

export type OfflineOptions = {
  allowDownload?: boolean;
  onProgress?: (loaded: number, total: number) => void;
  signal?: AbortSignal;
};

export function createOfflineTranslator(start: (() => Worker) | undefined) {
  // One request at a time: the Worker holds a whole model in memory. Later requests wait their turn (a second
  // note translated while the first model downloads), and a request cancelled while waiting never starts.
  let queue: Promise<unknown> = Promise.resolve();
  const enabled = (): boolean =>
    Boolean(start && globalThis.Worker && globalThis.navigator?.locks && globalThis.WebAssembly);

  function request(data: OfflineRequest, options: OfflineOptions = {}): Promise<OfflineResult> {
    if (!start || !enabled()) return Promise.resolve({ k: 'unsupported' });
    const signal = options.signal;
    if (signal?.aborted) return Promise.resolve({ k: 'cancelled' });
    const turn = queue.then(() =>
      signal?.aborted
        ? ({ k: 'cancelled' } as const)
        : exchange(start, data, { ...options, signal }),
    );
    queue = turn.catch(() => {});
    if (!signal) return turn;
    // Keep the waiting listener until settlement so an abort in the result turn still wins.
    let cancelWaiting: (() => void) | undefined;
    const waiting = new Promise<OfflineResult>((resolve) => {
      cancelWaiting = () => resolve({ k: 'cancelled' });
      signal.addEventListener('abort', cancelWaiting, { once: true });
    });
    return Promise.race([turn, waiting]).finally(() => {
      if (cancelWaiting) signal.removeEventListener('abort', cancelWaiting);
    });
  }

  return {
    enabled,
    async plan(from: string, to: string): Promise<OfflineResult> {
      const route = offlineRoute(from, to);
      return route ? request({ k: 'plan', route }) : { k: 'unsupported' };
    },
    async translate(
      text: string,
      from: string,
      to: string,
      options: OfflineOptions = {},
    ): Promise<OfflineResult> {
      const route = offlineRoute(from, to);
      if (!route) return { k: 'unsupported' };
      if (text.length > offlineInputLimit) return { k: 'too-long' };
      return request(
        { k: 'translate', route, text, allowDownload: options.allowDownload === true },
        options,
      );
    },
    /** The language of a text, or undefined when it cannot be told. Uses no model, so it never waits for one. */
    async language(text: string): Promise<string | undefined> {
      if (!start || !enabled()) return undefined;
      const r = await exchange(start, { k: 'detect', text: text.slice(0, offlineInputLimit) }, {});
      return r.k === 'language' ? r.tag : undefined;
    },
    stored: (): Promise<OfflineResult> => request({ k: 'stored' }),
    remove: (): Promise<OfflineResult> => request({ k: 'remove' }),
  };
}

/** One request to a fresh Worker, which is ended when the answer comes, on failure, on a timeout or on cancel. */
function exchange(
  start: () => Worker,
  data: OfflineRequest,
  options: OfflineOptions,
): Promise<OfflineResult> {
  return new Promise<OfflineResult>((resolve) => {
    const cancel = () => finish({ k: 'cancelled' });
    let worker: Worker | undefined;
    const timer = setTimeout(() => finish({ k: 'failed' }), 10 * 60 * 1000);
    function finish(value: OfflineResult): void {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', cancel);
      if (worker) {
        worker.onmessage = worker.onerror = worker.onmessageerror = null;
        worker.terminate();
      }
      resolve(value);
    }
    options.signal?.addEventListener('abort', cancel, { once: true });
    try {
      worker = start();
      worker.onmessage = ({ data }: MessageEvent<OfflineMessage>) => {
        if (data.k === 'result') finish(data.value);
        else if (data.k === 'progress') options.onProgress?.(data.loaded, data.total);
      };
      worker.onerror = worker.onmessageerror = () => finish({ k: 'failed' });
      worker.postMessage(data);
    } catch {
      finish({ k: 'failed' });
    }
  });
}

export const offlineTranslation = createOfflineTranslator(
  typeof __OFFLINE_TRANSLATION_URL__ === 'string' && __OFFLINE_TRANSLATION_URL__
    ? () => new Worker(__OFFLINE_TRANSLATION_URL__, { name: 'lava89-translation' })
    : undefined,
);
