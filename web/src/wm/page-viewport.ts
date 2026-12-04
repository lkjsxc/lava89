import { createKeyboardSeat, isAppleMobile } from './ios-keyboard.ts';

const FIELD = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
const TEXT_INPUT =
  'input:not([type="button"], [type="checkbox"], [type="color"], [type="file"], [type="hidden"], [type="image"], [type="radio"], [type="range"], [type="reset"], [type="submit"])';

function editsText(node: EventTarget | null): boolean {
  return (
    node instanceof HTMLElement &&
    (node.isContentEditable ||
      node.matches(`:is(${TEXT_INPUT}, textarea):not(:disabled, [readonly])`))
  );
}

/**
 * Tiles scroll inside the page; iOS must not leave it enlarged or moved after editing.
 * iPhone and iPad WebKit zoom to a focused field, and once zoomed a page cannot reliably be brought back (Safari
 * ignores viewport limits when scaling). The owner prefers no page zoom there at all (owner, 2026-11-29), so the
 * viewport keeps `maximum-scale=1` on those devices; others keep pinch. What remains is undoing iOS's scroll.
 */
export function keepPageInPlace(app: HTMLElement): () => void {
  const port = globalThis.visualViewport;
  const appleMobile = isAppleMobile();
  const keyboard = appleMobile && port ? createKeyboardSeat(app, port) : undefined;
  const viewport = appleMobile && document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  const content = viewport ? viewport.content : '';
  if (viewport) viewport.content = `${content}, maximum-scale=1`;
  let settled: ReturnType<typeof setTimeout> | undefined;
  let editing: { width: number; height: number; keyboard: boolean } | undefined;
  let returnToTop = false;
  const size = (p: VisualViewport) => ({ width: p.width * p.scale, height: p.height * p.scale });
  const normal = () => Math.abs((port?.scale ?? 1) - 1) <= 0.01;

  function begin(event: Event) {
    if (!viewport || !port || !editsText(event.target)) return;
    returnToTop = false;
    if (event.target instanceof HTMLElement) keyboard?.begin(event.target);
    editing ??= { ...size(port), keyboard: false };
  }

  function settle() {
    keyboard?.update();
    if (editing && port) {
      const current = size(port);
      if (Math.abs(current.width - editing.width) > 1) {
        editing = undefined; // The pre-keyboard height belongs to the old orientation or window size.
      } else {
        // Measure in unzoomed pixels and leave room for Safari's bars to expand or collapse.
        editing.keyboard ||= editing.height - current.height >= 120;
      }
    }
    clearTimeout(settled);
    settled = setTimeout(() => {
      const field = document.activeElement;
      const typing = editsText(field);
      const closed =
        !!editing && !!port && editing.keyboard && editing.height - size(port).height < 80;
      if (!typing || closed) {
        keyboard?.blur();
        returnToTop ||= closed;
        if (closed || !editing?.keyboard) editing = undefined;
      }
      if (normal() && (returnToTop || !field?.matches(FIELD))) {
        returnToTop = false;
        if (scrollX || scrollY) scrollTo(0, 0);
      }
    }, 100);
  }

  const on = [
    ['focusin', begin],
    ['pointerdown', begin],
    ['focusout', settle],
  ] as const;
  for (const [type, listener] of on) document.addEventListener(type, listener);
  port?.addEventListener('resize', settle);
  if (keyboard) {
    port?.addEventListener('scroll', settle);
    window.addEventListener('scroll', settle);
  }
  return () => {
    clearTimeout(settled);
    if (viewport) viewport.content = content;
    for (const [type, listener] of on) document.removeEventListener(type, listener);
    port?.removeEventListener('resize', settle);
    port?.removeEventListener('scroll', settle);
    window.removeEventListener('scroll', settle);
    keyboard?.dispose();
  };
}
