// A cancelled result confirms removal by the owning queue or Worker.

import { createSignal } from '../shared/signal.ts';
import { offerSound } from '../shared/sounds.ts';
import { type ActionWindowUpdate, stageable } from './action-window-types.ts';
import type { ActResult, ActWatch, Transport } from './client.ts';
import { type ActionWindowRetry, createActionWindows } from './client-action-window.ts';
import { recordSuccessfulAction } from './my-activity-local.ts';
import type { Action, FromEngine } from './protocol.ts';
import { createUploadLane } from './upload-lane.ts';

type SentCue = 'dm' | 'tink' | 'react' | 'repost';

function sentCue(action: Action): SentCue | undefined {
  if (action.a === 'dm.send') return 'dm';
  if (action.a !== 'publish') return;
  switch (action.what.k) {
    case 'note':
      return 'tink';
    case 'reaction':
    case 'nappletReaction':
      return 'react';
    case 'repost':
      return 'repost';
  }
}

type Pending = {
  action: Action;
  windowManaged: boolean;
  done(result: ActResult): void;
  watch?: ActWatch;
  upload: boolean;
  zap: boolean;
  cancelled: boolean;
  note: boolean;
  sound: SentCue | undefined;
  sounded: boolean;
  signed?: string;
  signer: boolean;
  pressedAt: number;
  muteAccount?: string;
};
export function createActionRequests(
  transport: Transport,
  next: () => string,
  addDelivery: (req: string, watch?: ActWatch) => void,
  cancelSign: (req: string, reply?: boolean) => void = () => {},
  stageActions: () => boolean = () => false,
) {
  const pending = new Map<string, Pending>(); // <=64 requests allowed by transport
  const posting = createSignal(false);
  const windows = createActionWindows(transport);
  const lane = createUploadLane(next);
  const sound = (entry: Pending, accepted: boolean): void => {
    if (entry.sound && !entry.sounded && !entry.cancelled && accepted) {
      entry.sounded = true;
      offerSound(entry.sound === 'dm' ? 'tink' : entry.sound);
    }
  };
  const finish = (result: ActResult): void => {
    const entry = pending.get(result.req);
    if (!entry) return;
    pending.delete(result.req);
    sound(
      entry,
      result.ok &&
        (entry.sound === 'dm'
          ? (result.dmDelivery?.accepted ?? 0) > 0
          : result.delivery?.some((r) => r.state === 'ok') === true),
    );
    if (entry.note) posting.set([...pending.values()].some((action) => action.note));
    windows.result(result, entry.action, entry.watch, result.id ?? entry.signed);
    entry.done(entry.windowManaged ? { ...result, windowManaged: true } : result);
  };
  const requests = {
    posting,
    windows: {
      rows: windows.rows,
      cancel: windows.cancel,
      dismiss: windows.dismiss,
      retry(req: string): void {
        const retry = windows.retry(req);
        if (retry) void requests.act(retry.action, retry.watch, retry);
      },
    },
    lifecycle(signal: AbortSignal): void {
      const flush = (): void => {
        if (stageActions()) windows.flush();
      };
      document.addEventListener(
        'visibilitychange',
        () => {
          if (document.visibilityState === 'hidden') flush();
        },
        { signal },
      );
      window.addEventListener('pagehide', flush, { signal, capture: true });
    },
    windowUpdate(msg: ActionWindowUpdate): void {
      if (msg.phase === 'snapshot') return;
      const entry = pending.get(msg.req);
      if (!entry) return;
      entry.windowManaged = true;
      windows.update(msg);
    },
    wantsMuteCrypt(req: string, account: string): boolean {
      const entry = pending.get(req);
      return entry?.muteAccount === account && !entry.cancelled;
    },
    wantsSign(req: string): boolean {
      const entry = pending.get(req);
      return entry !== undefined && !entry.cancelled;
    },
    signerContext(req: string) {
      const entry = pending.get(req);
      return (
        entry && {
          pressedAt: entry.pressedAt,
          cancelled: entry.signer && entry.cancelled,
          wait: entry.watch?.signerWait,
          timing: entry.watch?.postTiming,
        }
      );
    },
    progress(msg: Extract<FromEngine, { t: 'progress' }>): void {
      const entry = pending.get(msg.req);
      if (entry && !entry.cancelled) entry.watch?.progress?.(msg.sent, msg.total, msg);
    },
    signed(msg: Extract<FromEngine, { t: 'publish.signed' }>): void {
      const entry = pending.get(msg.req);
      if (!entry) return;
      entry.signed = msg.id;
      entry.watch?.signed?.(msg.id);
    },
    delivery(msg: Extract<FromEngine, { t: 'delivery' }>): void {
      const entry = pending.get(msg.req);
      if (entry?.sound && entry.sound !== 'dm')
        sound(
          entry,
          msg.relays.some((relay) => relay.state === 'ok'),
        );
      if (entry?.note && entry.signed && msg.relays.some((relay) => relay.state === 'ok')) {
        finish({ t: 'result', req: msg.req, ok: true, id: entry.signed, delivery: msg.relays });
      }
    },
    fallback(req: string): void {
      pending.get(req)?.watch?.fallback?.();
    },
    result: finish,
    act: (action: Action, watch?: ActWatch, retry?: ActionWindowRetry): Promise<ActResult> =>
      action.a === 'upload'
        ? lane.run(watch?.uploadSignal, () => requests.send(action, watch, retry))
        : requests.send(action, watch, retry),
    send(action: Action, watch?: ActWatch, retry?: ActionWindowRetry): Promise<ActResult> {
      const req = next();
      const upload = action.a === 'upload' || action.a === 'media.delete';
      const zap = action.a === 'zap.invoice' || action.a === 'wallet.pay';
      const note = action.a === 'publish' && action.what.k === 'note';
      const signal = upload ? watch?.uploadSignal : zap ? watch?.zapSignal : watch?.signerSignal;
      const signer = !upload && !zap && signal !== undefined;
      if (signal?.aborted)
        return Promise.resolve(
          signer
            ? { t: 'result', req, ok: false, error: { code: 'cancelled' } }
            : { t: 'result', req, ok: false, cancelled: true },
        );
      if (pending.size >= 64)
        return Promise.resolve({ t: 'result', req, ok: false, error: { code: 'internal' } });
      addDelivery(req, watch);
      return new Promise((done) => {
        const cancel = (): void => {
          const entry = pending.get(req);
          if (!entry || entry.cancelled) return;
          entry.cancelled = true;
          cancelSign(req, signer);
          if (upload) transport.post({ t: 'upload.cancel', req });
          else if (zap) transport.post({ t: 'zap.close', req });
        };
        const timer = upload
          ? setTimeout(() => {
              if (!pending.has(req)) return;
              finish({
                t: 'result',
                req,
                ok: false,
                error: {
                  code: 'upload-timeout',
                  message: action.a === 'upload' ? action.server : undefined,
                },
              });
              transport.post({ t: 'upload.cancel', req });
            }, 300_000)
          : action.a === 'dm.editor'
            ? setTimeout(
                () => finish({ t: 'result', req, ok: false, error: { code: 'internal' } }),
                15_000,
              )
            : zap
              ? setTimeout(() => {
                  if (!pending.has(req)) return;
                  finish({ t: 'result', req, ok: false, error: { code: 'offline' } });
                  transport.post({ t: 'zap.close', req });
                }, 95_000)
              : undefined;
        pending.set(req, {
          action,
          windowManaged: retry !== undefined,
          upload,
          zap,
          note,
          sound: sentCue(action),
          sounded: false,
          signer,
          signed: retry?.signed,
          pressedAt: performance.now(),
          muteAccount: action.a === 'mute' || action.a === 'mute.edit' ? action.as : undefined,
          watch,
          cancelled: false,
          done(result) {
            clearTimeout(timer);
            signal?.removeEventListener('abort', cancel);
            recordSuccessfulAction(action, result);
            done(result);
          },
        });
        if (note) posting.set(true);
        signal?.addEventListener('abort', cancel, { once: true });
        watch?.postTiming?.('dispatch');
        if (!retry && stageable(action)) windows.replace(action);
        windows.start(req, retry);
        transport.post(
          retry?.signed
            ? { t: 'action.window', op: 'retry', req, as: retry.account, id: retry.signed }
            : !retry && stageActions() && stageable(action)
              ? { t: 'action.window', op: 'stage', req, action }
              : { t: 'act', req, action },
          action.a === 'upload' ? [action.bytes] : undefined,
        );
      });
    },
    dispose(): void {
      lane.close();
      for (const [req, entry] of pending) {
        finish({ t: 'result', req, ok: false, error: { code: 'offline' } });
        if (entry.upload) transport.post({ t: 'upload.cancel', req });
        if (entry.zap) transport.post({ t: 'zap.close', req });
      }
      windows.dispose();
    },
  };
  return requests;
}
