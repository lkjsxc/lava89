// One current suggestion request. Closing it invalidates even callbacks already queued by a transport.
import type { Engine, SubHandlers, Subscription } from '../engine/client.ts';
import type { Query } from '../engine/protocol.ts';

export function createMentionRequest(engine: Engine) {
  let sub: Subscription | undefined;
  let serial = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const settled = () => clearTimeout(timer);
  const close = () => {
    serial++;
    settled();
    sub?.close();
    sub = undefined;
  };
  return {
    close,
    settled,
    ask(query: Query, handlers: Pick<SubHandlers, 'rows' | 'state'>, failed: () => void) {
      close();
      const current = serial;
      timer = setTimeout(() => {
        if (current !== serial) return;
        close();
        failed();
      }, 15_000);
      try {
        const opened = engine.open(query, {
          rows: (...args) => {
            if (current === serial) handlers.rows(...args);
          },
          patch: () => {
            if (current === serial) sub?.window('top', 0, 6);
          },
          state: (state) => {
            if (current === serial) handlers.state?.(state);
          },
        });
        sub = opened;
        opened.window('top', 0, 6);
        opened.visible(true);
      } catch {
        close();
        failed();
      }
    },
  };
}
