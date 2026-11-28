// Permanent consumer retirement, after its own image callbacks have been removed.
// A remaining peer or redraw grace may still use the native request; never clear its source here.
function removeWhenSourceClears(img: HTMLImageElement): void {
  if (!img.hasAttribute('src')) {
    img.remove();
    return;
  }
  // This scope retains only the retired image and observer, never the caller's release/UI.
  const observer = new MutationObserver(() => {
    if (img.hasAttribute('src')) return;
    observer.disconnect();
    img.remove();
  });
  observer.observe(img, { attributes: true, attributeFilter: ['src'] });
}

export function retireImage(img: HTMLImageElement, release: () => void): void {
  // Even off-DOM posters need a final RemovedFrom after late source cleanup.
  const fragment = img.ownerDocument.createDocumentFragment();
  fragment.append(img);
  release();
  removeWhenSourceClears(img);
}
