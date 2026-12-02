// Hidden browsing contexts retain JS state but not host activity. The pool
// is page-wide; explicit close and unmount release membership immediately.
const retention = { hiddenLimit: 3, hiddenMs: 10 * 60 * 1000 } as const;
type Hidden = { shown: number; until: number; close(): void; timer: ReturnType<typeof setTimeout> };
const hidden = new Map<() => void, Hidden>();
let serial = 0;

export function createNappletRetention(close: () => void) {
  let shown = 0;
  const forget = (): void => {
    const entry = hidden.get(close);
    if (entry) clearTimeout(entry.timer);
    hidden.delete(close);
  };
  const expire = (): void => {
    for (const entry of hidden.values()) if (Date.now() >= entry.until) entry.close();
  };
  return {
    show(): void {
      expire();
      forget();
      shown = ++serial;
    },
    hide(): void {
      expire();
      if (hidden.has(close)) return;
      hidden.set(close, {
        shown,
        until: Date.now() + retention.hiddenMs,
        close,
        timer: setTimeout(close, retention.hiddenMs),
      });
      if (hidden.size > retention.hiddenLimit) {
        const oldest = [...hidden.values()].reduce((a, b) => (a.shown < b.shown ? a : b));
        oldest.close();
      }
    },
    forget,
  };
}
