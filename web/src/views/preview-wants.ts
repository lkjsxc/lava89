import type { Subscription } from '../engine/client.ts';
import type { Signal } from '../shared/signal.ts';
import { syncReferenceSlots } from './reference-slot.ts';

/** Pixels only: supply near, uncovered ids to the engine. Hiding and unmounting release all wants. */
export function createPreviewWants(
  el: HTMLElement,
  sub: () => Pick<Subscription, 'id' | 'near' | 'references'> | undefined,
  viewport: HTMLElement = el,
  visible?: Pick<Signal<boolean>, 'subscribe'>,
): { sync(): void; dispose(): void } {
  el.dataset.previewScope = 'true';
  let frame = 0;
  let previous = '';
  let previousReferences = '';
  const read = (): void => {
    frame = 0;
    const refs = syncReferenceSlots(el, viewport);
    const current = sub();
    const refSig = `${current?.id}:${refs.ids.join()}`;
    if (refSig !== previousReferences) {
      previousReferences = refSig;
      current?.references?.(refs.ids);
    }
    if (refs.more) sync();
    const bounds = viewport.getBoundingClientRect();
    const ids = new Set<string>(); // bound: the engine accepts at most 32 near IDs per view
    if (bounds.height)
      for (const n of el.querySelectorAll<HTMLElement>('[data-previews]')) {
        if (n.closest('[data-preview-scope]') !== el) continue;
        const id = n.dataset.previews;
        if (!id || ids.has(id) || (n.matches('.note') && !n.querySelector('.content'))) continue;
        const rect = n.getBoundingClientRect();
        const fold = n.closest('.content.folded');
        if (fold && rect.top >= fold.getBoundingClientRect().bottom) continue;
        if (rect.height > 0 && rect.bottom >= bounds.top - 400 && rect.top <= bounds.bottom + 400)
          ids.add(id);
        if (ids.size === 32) break;
      }
    const near = [...ids];
    const sig = `${current?.id}:${near.join()}`;
    if (sig !== previous) {
      previous = sig;
      current?.near(near);
    }
  };
  const sync = (): void => {
    if (!frame) frame = requestAnimationFrame(read);
  };
  const offVisible = visible?.subscribe(sync);
  viewport.addEventListener('scroll', sync, { passive: true });
  document.addEventListener('visibilitychange', sync);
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
      document.removeEventListener('visibilitychange', sync);
      delete el.dataset.previewScope;
      el.removeEventListener('note-content-changed', sync);
      sub()?.near([]);
      sub()?.references?.([]);
    },
  };
}
