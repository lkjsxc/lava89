// Native image elements do not expose frame counts or encoded bytes. For remote images,
// conservatively include ambiguous formats/URLs rather than fetch them again to inspect headers.
export function markAnimation(img: HTMLImageElement, source: string, quiet = false): void {
  if (img.dataset.animation === 'skip') return;
  const url = source.split(/[?#]/, 1)[0] ?? '';
  const staticType =
    /\.(?:jpe?g|svg|bmp|ico)$/i.test(url) ||
    /^data:image\/(?:jpeg|svg\+xml|bmp|x-icon)(?:;|,)/i.test(source);
  if (staticType) {
    delete img.dataset.animation;
    return;
  }
  img.dataset.animation = quiet || img.dataset.animation === 'quiet' ? 'quiet' : 'media';
}
