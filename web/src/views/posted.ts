import type { Delivery } from '../engine/protocol.ts';

/** A composer dispatches this on its element when the first relay accepted its note (the phone's Post layer closes on it). */
export const POSTED = 'lava89-posted';

/** Announces a publish once per send: `seen` with each delivery update, `next` when another send starts. */
export function createPosted(el: HTMLElement): {
  seen(relays: readonly Delivery[]): void;
  next(): void;
} {
  let told = false;
  return {
    seen(relays) {
      if (told || !relays.some((r) => r.state === 'ok')) return;
      told = true;
      el.dispatchEvent(new CustomEvent(POSTED, { bubbles: true }));
    },
    next: () => void (told = false),
  };
}
