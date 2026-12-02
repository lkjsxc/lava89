// A narrow screen: where a tile's head keeps only its title and "..." (Maximize and Collapse move into that menu).
// It is the width where tabs already narrow alike (ui.css `.tab`), so the head's buttons and its tabs agree.
export const NARROW = '(max-width: 759px)';
export const narrowNow = (): boolean => globalThis.matchMedia?.(NARROW).matches ?? false;
export function watchNarrow(changed: () => void): () => void {
  const query = globalThis.matchMedia?.(NARROW);
  query?.addEventListener('change', changed);
  return () => query?.removeEventListener('change', changed);
}
