import type { Subscription } from '../engine/client.ts';
import type { Signal } from '../shared/signal.ts';
import { syncReferenceSlots } from './reference-slot.ts';

/** Pixels only: supply near, uncovered ids to the engine. Hiding and unmounting release all wants. */
export function createPreviewWants(
  el: HTMLElement,
  sub: () => Pick<Subscription, 'id' | 'near' | 'references'> | undefined,
  viewport: HTMLElement = el,
  visible?: Pick<Signal<boolean>, 'get' | 'subscribe'>,
  list?: HTMLElement,
): { sync(): void; dispose(): void } {
  el.dataset.previewScope = 'true';
  let frame = 0;
  let previous = '';
  let previousReferences = '';
  const read = (): void => {
    frame = 0;
    const refs =
      visible?.get() === false
        ? { ids: [], previews: [], more: false }
        : syncReferenceSlots(el, viewport, list);
    const current = sub();
    const refSig = `${current?.id}:${refs.ids.join()}`;
    if (refSig !== previousReferences) {
      previousReferences = refSig;
      current?.references?.(refs.ids);
    }
    if (refs.more) sync();
    const near = refs.previews;
    const sig = `${current?.id}:${near.join()}`;
    if (sig !== previous) {
      previous = sig;
      current?.near(near);
    }
  };
  const sync = (): void => {
    if (!frame) frame = requestAnimationFrame(read);
  };
  const visibility = (): void => {
    if (!document.hidden && visible?.get() !== false) return sync();
    cancelAnimationFrame(frame);
    read();
  };
  const offVisible = visible?.subscribe(visibility);
  viewport.addEventListener('scroll', sync, { passive: true });
  document.addEventListener('visibilitychange', visibility);
  el.addEventListener('note-content-changed', sync);
  const sizes = new ResizeObserver(sync);
  sizes.observe(el);
  if (viewport !== el) sizes.observe(viewport);
  return {
    sync,
    dispose: () => {
      cancelAnimationFrame(frame);
      sizes.disconnect();
      offVisible?.();
      viewport.removeEventListener('scroll', sync);
      document.removeEventListener('visibilitychange', visibility);
      delete el.dataset.previewScope;
      el.removeEventListener('note-content-changed', sync);
      sub()?.near([]);
      sub()?.references?.([]);
    },
  };
}
