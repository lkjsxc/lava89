// A data refresh can replace both the category toolbar and every grid cell.
// Keep the drawing that received pointerdown until the browser has dispatched
// its click (or canceled the gesture). Never synthesize a click: scrolling,
// long presses and releases outside the pressed control retain native behavior.
export function holdPickerRefresh(panel: HTMLElement, draw: () => void) {
  const listeners = new AbortController();
  const { signal } = listeners;
  const pointers = new Set<number>();
  let pending = false;
  let settling: ReturnType<typeof setTimeout> | undefined;

  function flush(): void {
    clearTimeout(settling);
    settling = undefined;
    if (pointers.size || !pending) return;
    pending = false;
    draw();
  }

  function afterRelease(delay: number): void {
    clearTimeout(settling);
    settling = setTimeout(flush, delay);
  }

  panel.addEventListener(
    'pointerdown',
    (e) => {
      clearTimeout(settling);
      settling = undefined;
      pointers.add(e.pointerId);
    },
    { capture: true, signal },
  );
  window.addEventListener(
    'pointerup',
    (e) => {
      if (!pointers.delete(e.pointerId) || pointers.size) return;
      // Some touch browsers dispatch the compatibility click after pointerup.
      // If no click follows (e.g. a drag), release the drawing anyway.
      afterRelease(e.pointerType === 'touch' ? 350 : 0);
    },
    { capture: true, signal },
  );
  window.addEventListener(
    'pointercancel',
    (e) => {
      if (pointers.delete(e.pointerId) && !pointers.size) afterRelease(0);
    },
    { capture: true, signal },
  );
  window.addEventListener(
    'click',
    () => {
      if (settling !== undefined && !pointers.size) afterRelease(0);
    },
    { capture: true, signal },
  );

  return {
    refresh(): void {
      if (pointers.size || settling !== undefined) pending = true;
      else draw();
    },
    stop(): void {
      listeners.abort();
      clearTimeout(settling);
      pointers.clear();
      pending = false;
    },
  };
}
