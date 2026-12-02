import { createSignal, type Signal } from '../shared/signal.ts';
import {
  cryptWithExtension,
  type Extension,
  extensionSign,
  findExtension,
  syncExtensionSupported,
} from './client-crypto.ts';
import type { Transport } from './client-transport.ts';
import type { FromEngine, SyncOperation, SyncRecord } from './protocol.ts';
import type { SignerOrchestrator } from './signer-orchestrator.ts';
import { paused, sessionFailure } from './sync-consent.ts';

export type SyncReply = { status: string; records: readonly SyncRecord[] };
export type SyncMode =
  | 'local'
  | 'extension'
  | 'loading'
  | 'signed-out'
  | 'opt-out'
  | 'extension-opt-out'
  | 'locked'
  | 'unsupported-signer';
export type SyncStatus = {
  account: string;
  state:
    | 'disabled'
    | 'syncing'
    | 'synced'
    | 'unsupported-signer'
    | 'consent-denied'
    | 'no-write-relays'
    | 'error';
  reason?: string;
  lastSyncedAt?: number;
  reads: number;
  writes: number;
  pending: number;
};
export type SyncClient = {
  readonly status: Signal<SyncStatus>;
  session(account: string, mode: SyncMode): void;
  request(account: string, operation: SyncOperation): Promise<SyncReply>;
  cancel(): void;
  retry(): void;
  onRetry(fn: () => void): () => void;
};
type SignerMessage = Extract<FromEngine, { t: 'sync.signer' }>;
type Pending = {
  account: string;
  operation: SyncOperation;
  abort: AbortController;
  sent: boolean;
  extension?: Extension;
  call?: string;
  finish(reply: SyncReply): void;
};
const reply = (status: string): SyncReply => ({ status, records: [] });
export function createSyncClient(transport: Transport, orchestrator?: SignerOrchestrator) {
  const pending = new Map<string, Pending>(); // at most eight finite jobs
  const retryListeners = new Set<() => void>();
  const status = createSignal<SyncStatus>({
    account: '',
    state: 'disabled',
    reason: 'loading',
    reads: 0,
    writes: 0,
    pending: 0,
  });
  let serial = 0;
  let account = '';
  let mode: SyncMode = 'loading';
  let capabilityProbe: AbortController | undefined;
  const allowed = (): boolean => mode === 'local' || mode === 'extension';
  const denied = (): string | undefined => {
    const value = sessionFailure(account);
    return mode === 'extension' && paused(value) ? value : undefined;
  };
  const state = (code: string): Pick<SyncStatus, 'state' | 'reason'> =>
    code === 'ok' || code === 'unchanged'
      ? { state: 'synced', reason: undefined }
      : paused(code)
        ? { state: 'consent-denied', reason: code }
        : code === 'unsupported' || code === 'signer-missing'
          ? { state: 'unsupported-signer', reason: code }
          : code === 'no-write-relay'
            ? { state: 'no-write-relays', reason: code }
            : { state: 'error', reason: code };
  const cancel = (): void => {
    capabilityProbe?.abort();
    capabilityProbe = undefined;
    if ([...pending.values()].some((job) => job.sent)) transport.post({ t: 'sync.cancel' });
    for (const job of pending.values()) job.finish(reply('cancelled'));
  };
  const report = (code: string, operation?: SyncOperation): void => {
    if (mode === 'extension' && paused(code)) sessionFailure(account, code);
    const ok = code === 'ok' || code === 'unchanged';
    status.update((s) => ({
      ...s,
      ...(code === 'cancelled' ? {} : state(code)),
      ...(ok
        ? {
            lastSyncedAt: Date.now(),
            reads: s.reads + Number(operation?.op === 'read'),
            writes: s.writes + Number(operation?.op === 'write'),
          }
        : {}),
      pending: pending.size,
    }));
  };
  const handleSigner = async (message: SignerMessage): Promise<void> => {
    const job = pending.get(message.req);
    if (!job?.extension || !orchestrator || job.account !== message.account || job.call) return;
    const { extension } = job;
    const valid = () =>
      pending.get(message.req) === job &&
      account === message.account &&
      mode === 'extension' &&
      !job.abort.signal.aborted &&
      !denied();
    const check = (): void => {
      if (!valid()) throw new Error('cancelled');
    };
    const send = (value?: string, error?: string): void => {
      if (pending.get(message.req) === job && !job.abort.signal.aborted)
        transport.post({ t: 'sync.signer.reply', call: message.call, value, error });
    };
    if (
      !valid() ||
      message.data.length > 48 * 1024 ||
      (job.operation.op === 'read'
        ? message.operation !== 'nip44.decrypt'
        : message.operation === 'nip44.decrypt')
    ) {
      send(undefined, 'cancelled');
      return;
    }
    job.call = message.call;
    try {
      const value = await orchestrator.run(
        message.weight,
        (call) => {
          const guarded: typeof call = (method) => call(method, check);
          return message.operation === 'sign'
            ? extensionSign(
                { t: 'sign', req: message.call, pubkey: message.account, event: message.data },
                guarded,
                extension,
              )
            : cryptWithExtension(
                {
                  t: 'crypt',
                  req: message.call,
                  pubkey: message.account,
                  peer: message.account,
                  operation: message.operation,
                  data: message.data,
                },
                guarded,
                extension,
              );
        },
        job.abort.signal,
        message.expiresAt,
      );
      check();
      send(value);
    } catch (cause) {
      const code = cause instanceof Error ? cause.message : 'signer-refused';
      const error = ['cancelled', 'signer-timeout', 'signer-missing', 'unsupported'].includes(code)
        ? code
        : 'signer-refused';
      if (paused(error) && valid()) {
        report(error);
      }
      send(undefined, error);
    } finally {
      job.call = undefined;
    }
  };
  return {
    status,
    session(next: string, nextMode: SyncMode): void {
      if (account === next && mode === nextMode && mode !== 'extension-opt-out') return;
      cancel();
      const changed = account !== next;
      if (
        !changed &&
        (mode === 'opt-out' || mode === 'extension-opt-out') &&
        nextMode === 'extension'
      )
        sessionFailure(next, null);
      account = next;
      mode = nextMode;
      const failure = denied();
      status.update((s) => ({
        ...(changed ? { reads: 0, writes: 0 } : s),
        account: next,
        ...(failure
          ? state(failure)
          : allowed()
            ? { state: 'syncing' as const, reason: undefined }
            : ({
                state: mode === 'unsupported-signer' ? mode : 'disabled',
                reason: mode === 'extension-opt-out' ? 'opt-out' : mode,
              } as const)),
        pending: 0,
      }));
      // Even opted out, inspect injection capability without invoking any signer method.
      if (mode === 'extension-opt-out') {
        const probe = new AbortController();
        capabilityProbe = probe;
        const unsupported = (code: string): void => {
          if (!probe.signal.aborted) status.update((s) => ({ ...s, ...state(code) }));
        };
        void findExtension({ signal: probe.signal, pressedAt: performance.now() }).then(
          (ext) => {
            if (!syncExtensionSupported(ext) || !orchestrator) unsupported('unsupported');
          },
          () => unsupported('signer-missing'),
        );
      }
    },
    request(owner: string, operation: SyncOperation): Promise<SyncReply> {
      if (owner !== account || !allowed()) return Promise.resolve(reply('cancelled'));
      const failure = denied();
      if (failure) {
        report(failure);
        return Promise.resolve(reply(failure));
      }
      if (pending.size >= 8) return Promise.resolve(reply('busy'));
      return new Promise((resolve) => {
        const req = `sync-${++serial}`;
        const abort = new AbortController();
        const finish = (answer: SyncReply): void => {
          if (!pending.delete(req)) return;
          clearTimeout(timer);
          abort.abort();
          report(answer.status, operation);
          resolve(answer);
        };
        const timer = setTimeout(
          () => {
            const code = mode === 'extension' && job.call ? 'signer-timeout' : 'offline';
            finish(reply(code));
            if (job.sent) transport.post({ t: 'sync.cancel' });
            cancel();
          },
          mode === 'extension' ? 120_000 : 25_000,
        );
        const job: Pending = { account: owner, operation, abort, sent: false, finish };
        pending.set(req, job);
        status.update((s) => ({
          ...s,
          state: 'syncing',
          reason: undefined,
          pending: pending.size,
        }));
        const send = (): void => {
          if (abort.signal.aborted) return;
          job.sent = true;
          transport.post({ t: 'sync.request', req, account: owner, operation });
        };
        if (mode !== 'extension') send();
        else
          void findExtension({ signal: abort.signal, pressedAt: performance.now() }).then(
            (ext) => {
              if (!syncExtensionSupported(ext) || !orchestrator) finish(reply('unsupported'));
              else {
                job.extension = ext;
                send();
              }
            },
            () => finish(reply('signer-missing')),
          );
      });
    },
    receive(message: FromEngine): boolean {
      if (message.t === 'sync.signer') {
        void handleSigner(message);
        return true;
      }
      if (message.t !== 'sync.result') return false;
      pending.get(message.req)?.finish(message);
      return true;
    },
    cancel,
    retry(): void {
      if (!allowed()) return;
      sessionFailure(account, null);
      for (const fn of retryListeners) fn();
    },
    onRetry(fn: () => void): () => void {
      retryListeners.add(fn);
      return () => void retryListeners.delete(fn);
    },
  };
}
