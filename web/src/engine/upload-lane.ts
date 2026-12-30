// The Worker takes four uploads at once and refuses a fifth. A draft holds eight files, so later ones wait here for a
// place, wherever in the page they come from. Owner: this page; a waiting upload leaves when it starts, is cancelled
// or the client closes.
import type { ActResult } from './client.ts';

const PLACES = 4; // worker_upload_input.rs admits as many

export function createUploadLane(next: () => string) {
  let running = 0;
  const queue: { start(): void; drop(): void }[] = []; // at most eight files per composer
  const settled = (): void => {
    running--;
    queue.shift()?.start();
  };
  return {
    run(signal: AbortSignal | undefined, send: () => Promise<ActResult>): Promise<ActResult> {
      const go = (): Promise<ActResult> => {
        running++;
        return send().finally(settled);
      };
      if (running < PLACES) return go();
      return new Promise((done) => {
        const cancel = (): void => {
          queue.splice(queue.indexOf(place), 1);
          done({ t: 'result', req: next(), ok: false, cancelled: true });
        };
        const place = {
          start(): void {
            signal?.removeEventListener('abort', cancel);
            done(go());
          },
          drop(): void {
            signal?.removeEventListener('abort', cancel);
            done({ t: 'result', req: next(), ok: false, error: { code: 'offline' } });
          },
        };
        queue.push(place);
        signal?.addEventListener('abort', cancel, { once: true });
      });
    },
    close(): void {
      for (const place of queue.splice(0)) place.drop();
    },
  };
}
