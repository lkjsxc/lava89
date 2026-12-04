import type { Delivery, Draft } from '../engine/protocol.ts';

/** A composer dispatches this on its element when the first relay accepted its note (the phone's Post layer closes on it). */
export const POSTED = 'lava89-posted';
const attempts = new WeakMap<HTMLElement, object>(); // one token per mounted composer
export const postAttempt = (el: HTMLElement): object | undefined => attempts.get(el);

/** Announces a publish once per send: `seen` with each delivery update, `next` when another send starts. */
export function createPosted(el: HTMLElement): {
  seen(relays: readonly Delivery[], draft: Draft): void;
  next(draft: Draft): void;
} {
  let told = false;
  let latest: Draft | undefined;
  return {
    seen(relays, draft) {
      if (told || !relays.some((r) => r.state === 'ok')) return;
      told = true;
      // Restored drafts and retries still announce success, while an input send carries its own token.
      const detail = draft === latest ? postAttempt(el) : undefined;
      el.dispatchEvent(new CustomEvent(POSTED, { bubbles: true, detail }));
    },
    next(draft) {
      told = false;
      latest = draft;
      attempts.set(el, {});
    },
  };
}
