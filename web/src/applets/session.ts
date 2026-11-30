// One watchdog and one in-flight call per dedicated applet Worker.
import {
  APPLET_CALL_MS,
  type AppletError,
  type HostMessage,
  type Reply,
  type WireObject,
  type WorkerMessage,
} from './abi.ts';

declare const __APPLET_WORKER__: string;

type Entry = { message: WireObject; gesture: boolean };
export function createAppletSession(
  init: WireObject,
  received: (reply: Reply, gesture: boolean) => void,
  stopped: (reason: AppletError) => void,
) {
  const worker = new Worker(__APPLET_WORKER__, { type: 'module', name: 'lkjstr-applet' });
  // The first item is init. At most 32 pending messages, even under heavy input.
  const queue: Entry[] = [{ message: { init }, gesture: false }];
  let current: Entry | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let compiled = false;
  let initialized = false;
  let disposed = false;
  let reactions = 0;

  const close = (): void => {
    disposed = true;
    clearTimeout(timer);
    queue.length = 0;
    worker.terminate();
  };
  const fail = (reason: AppletError): void => {
    if (disposed) return;
    close();
    stopped(reason);
  };
  const send = (message: HostMessage, transfer?: ArrayBuffer): void =>
    worker.postMessage(message, transfer ? [transfer] : []);
  const next = (): void => {
    if (disposed || current || !compiled) return;
    current = queue.shift();
    if (!current) return;
    timer = setTimeout(() => fail('timeout'), APPLET_CALL_MS);
    send({ type: 'run', message: current.message });
  };
  worker.addEventListener('error', (event) => {
    event.preventDefault();
    fail('invalid');
  });
  worker.addEventListener('messageerror', () => fail('invalid'));
  worker.addEventListener('message', ({ data }: MessageEvent<WorkerMessage>) => {
    if (disposed) return;
    clearTimeout(timer);
    if (data.type === 'failed') return fail(data.reason);
    if (data.type === 'compiled' && !compiled) {
      compiled = true;
      return next();
    }
    if (data.type !== 'reply' || !current || (!initialized && data.reply.abi !== 1))
      return fail('invalid');
    initialized = true;
    // Keep current occupied while reply callbacks enqueue effect results.
    received(data.reply, current.gesture);
    current = undefined;
    next();
  });
  return {
    start(bytes: ArrayBuffer): void {
      if (disposed) return;
      timer = setTimeout(() => fail('timeout'), 5000);
      send({ type: 'load', bytes }, bytes);
    },
    post(message: WireObject, gesture = false): void {
      if (disposed) return;
      if (message.event || message.tick !== undefined) reactions = 0;
      if (message.result && ++reactions > 64) return fail('invalid');
      const event = message.event as { id: string; value: unknown } | undefined;
      const last = queue.at(-1);
      // The latest queued string edit supersedes older queued edits from the same control.
      if (
        event &&
        typeof event.value === 'string' &&
        (last?.message.event as typeof event)?.id === event.id
      )
        queue.pop();
      if (queue.length >= 32) return fail('invalid');
      queue.push({ message, gesture });
      next();
    },
    close,
  };
}
