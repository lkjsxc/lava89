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
 * iOS zooms to a focused field unless the viewport forbids scaling at that moment, and once zoomed a page cannot
 * reliably be brought back (Safari ignores viewport limits when scaling). So an edit that starts at normal scale
 * holds `maximum-scale=1` from its touch or focus until it ends. Safari still lets the reader pinch meanwhile; a
 * WebView that honours the limit (other iPhone browsers) allows pinch again as soon as the edit ends.
 */
export function keepPageInPlace(): () => void {
  const port = globalThis.visualViewport;
  const appleMobile =
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const viewport = appleMobile && document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  let settled: ReturnType<typeof setTimeout> | undefined;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let held: string | undefined; // The page's own viewport options while the limit holds.
  let editing: { width: number; height: number; keyboard: boolean } | undefined;
  let returnToTop = false;
  const size = (p: VisualViewport) => ({ width: p.width * p.scale, height: p.height * p.scale });
  const normal = () => Math.abs((port?.scale ?? 1) - 1) <= 0.01;

  function hold() {
    clearTimeout(deadline);
    if (!viewport || held !== undefined) return;
    held = viewport.content;
    viewport.content = `${held}, maximum-scale=1`;
  }

  function release() {
    clearTimeout(deadline);
    if (!viewport || held === undefined) return;
    viewport.content = held;
    held = undefined;
  }

  function letGo() {
    if (held === undefined) return;
    if (normal()) return release();
    // WebKit clamps a scale that slipped past the limit. Give it time to report normal scale before releasing.
    clearTimeout(deadline);
    deadline = setTimeout(release, 500);
  }

  function begin(event: Event) {
    if (!viewport || !port || !editsText(event.target)) return;
    returnToTop = false;
    if (!normal()) return; // The reader zoomed in; editing leaves their zoom as it is.
    hold();
    editing ??= { ...size(port), keyboard: false };
  }

  function touched() {
    if (held !== undefined) settle(); // A touch that did not end in an edit gives the limit back.
  }

  function gesture() {
    // A pinch belongs to the reader, including one started while typing.
    editing = undefined;
    returnToTop = false;
    release();
  }

  function settle() {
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
        letGo();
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
    ['pointerup', touched],
    ['pointercancel', touched],
    ['gesturestart', gesture],
  ] as const;
  for (const [type, listener] of on) document.addEventListener(type, listener);
  port?.addEventListener('resize', settle);
  return () => {
    clearTimeout(settled);
    release();
    for (const [type, listener] of on) document.removeEventListener(type, listener);
    port?.removeEventListener('resize', settle);
  };
}
