import type { Transport } from './client-transport.ts';
import type { AppletEvent, FromEngine, NappletArtifact } from './protocol.ts';

type Reply = Extract<FromEngine, { t: 'napplet.artifact' | 'napplet.artifact.progress' }>;
type Job = {
  finish(result: NappletArtifact, cancel?: boolean): void;
  progress?: (host: string) => void;
};

export function createNappletClient(transport: Transport) {
  const pending = new Map<string, Job>(); // Maximum four requests, tied to the view's lifetime.
  let serial = 0;
  return {
    seed(events: readonly AppletEvent[]): void {
      transport.post({ t: 'napplet.manifests', events });
    },
    load(
      event: AppletEvent,
      options: {
        bundled?: string;
        account?: string;
        signal: AbortSignal;
        progress?: Job['progress'];
      },
    ) {
      const { bundled, account, signal, progress } = options;
      return new Promise<NappletArtifact>((resolve) => {
        if (signal.aborted) return resolve({ fault: 'artifact-unavailable' });
        if (pending.size >= 4) return resolve({ fault: 'busy' });
        const req = `napplet-${++serial}`;
        const cancel = (): void => finish({ fault: 'artifact-unavailable' }, true);
        const finish: Job['finish'] = (result, close) => {
          clearTimeout(timer);
          signal.removeEventListener('abort', cancel);
          pending.delete(req);
          if (close) transport.post({ t: 'napplet.artifact.close', req });
          resolve(result);
        };
        const timer = setTimeout(cancel, 22_000);
        signal.addEventListener('abort', cancel, { once: true });
        pending.set(req, { finish, progress });
        transport.post({ t: 'napplet.artifact', req, event, bundled, account });
      });
    },
    receive(result: Reply): void {
      const job = pending.get(result.req);
      if (result.t === 'napplet.artifact.progress') job?.progress?.(result.host);
      else job?.finish(result);
    },
    dispose(): void {
      for (const job of pending.values()) job.finish({ fault: 'artifact-unavailable' }, true);
    },
  };
}
