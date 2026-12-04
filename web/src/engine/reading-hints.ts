// Reading selects a background cache/zap priority; it does not move a window.
// Keep the local snapshot's exact reading position, but send only the leading
// and latest hints to the Worker during motion.
import type { Transport } from './client-transport.ts';
import type { ToEngine } from './protocol.ts';

const INTERVAL_MS = 500;
type Reading = Extract<ToEngine, { t: 'reading' }>;
type Lane = {
  sent: Reading;
  at: number;
  latest?: Reading;
  timer?: ReturnType<typeof setTimeout>;
};

export function coalesceReadingHints(inner: Transport): Transport {
  const lanes = new Map<string, Lane>(); // At most one lane per open subscription.
  let closed = false;
  const send = (lane: Lane, reading: Reading): void => {
    clearTimeout(lane.timer);
    lane.timer = lane.latest = undefined;
    if (lane.sent.key === reading.key) return;
    lane.sent = reading;
    lane.at = performance.now();
    inner.post(reading);
  };
  const flush = (lane: Lane): void => {
    if (lane.latest) send(lane, lane.latest);
  };
  return {
    post(message, transfer) {
      if (closed) return;
      if (message.t === 'reading') {
        const lane = lanes.get(message.sub);
        if (!lane) {
          lanes.set(message.sub, { sent: message, at: performance.now() });
          inner.post(message);
          return;
        }
        const wait = INTERVAL_MS - (performance.now() - lane.at);
        if (message.key === null || wait <= 0) send(lane, message);
        else {
          lane.latest = message;
          if (message.key === lane.sent.key) {
            clearTimeout(lane.timer);
            lane.timer = lane.latest = undefined;
          } else lane.timer ??= setTimeout(() => flush(lane), wait);
        }
        return;
      }
      // A real command keeps its ordering with a reading hint. Preview/media
      // observations are independent of the current reading key.
      if (message.t === 'window' || message.t === 'close' || message.t === 'open') {
        const lane = lanes.get(message.sub);
        if (lane) {
          flush(lane);
          if (message.t !== 'window') lanes.delete(message.sub);
        }
      } else if (
        message.t === 'hint' ||
        message.t === 'act' ||
        message.t === 'configure' ||
        message.t === 'relays'
      ) {
        for (const lane of lanes.values()) flush(lane);
      }
      inner.post(message, transfer);
    },
    listen: (fn) => inner.listen(fn),
    close() {
      closed = true;
      for (const lane of lanes.values()) clearTimeout(lane.timer);
      lanes.clear();
      inner.close();
    },
  };
}
