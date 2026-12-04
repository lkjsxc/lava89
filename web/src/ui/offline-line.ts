// One quiet top-bar indicator, with the full explanation in the ordinary popover. It does not resize the workspace chips.
import type { Engine } from '../engine/client.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { openPopover } from '../wm/menus.ts';

/** The browser's word is quick to settle; a short blip of it is not an outage. */
const BROWSER_MS = 2_000;
/** Relays connect one by one at start and after a return to the page: this long with none at all is an outage. */
const RELAYS_MS = 10_000;

export function mountOfflineLine(
  name: HTMLElement,
  gap: HTMLElement,
  layer: HTMLElement,
  engine: Engine,
  openRelays: () => void,
): { render(): void; dispose(): void } {
  let cause: 'browser' | 'relays' | undefined;
  let close: (() => void) | undefined;
  const label = h('button', { class: 'offline offline-label', hidden: true });
  const mark = h('button', { class: 'offline offline-mark', hidden: true });
  const show = (anchor: HTMLElement): void => {
    if (!cause) return;
    close?.();
    close = openPopover(
      layer,
      anchor,
      h('div', { class: 'menu offline-explanation', role: 'status' }, t(`offline.${cause}`)),
      { closed: () => (close = undefined) },
    );
  };
  for (const button of [label, mark]) {
    button.addEventListener('click', () => {
      if (cause !== 'relays') return show(button);
      close?.();
      openRelays();
    });
    button.addEventListener('pointerenter', (event) => {
      if (event.pointerType === 'mouse') show(button);
    });
    button.addEventListener('pointerleave', (event) => {
      if (event.pointerType === 'mouse') close?.();
    });
  }
  name.append(mark);
  gap.append(label);
  const render = (): void => {
    for (const button of [label, mark]) {
      button.hidden = !cause;
      if (cause) {
        button.setAttribute('aria-label', t(`offline.${cause}.short`));
        button.setAttribute('aria-description', t(`offline.${cause}`));
      }
    }
    label.textContent = cause ? t(`offline.${cause}.short`) : '';
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let since = performance.now(); // since when the page is visible and no relay is connected
  let wentOffline = performance.now(); // when the browser last said it went offline
  const why = (): 'browser' | 'relays' | undefined => {
    if (!navigator.onLine) return 'browser';
    const s = engine.status.get();
    return s.wanted > 0 && s.connected === 0 ? 'relays' : undefined;
  };
  const draw = (): void => {
    clearTimeout(timer);
    const now = performance.now();
    const next = why();
    if (next !== 'relays' || document.hidden) since = now;
    if (!next) {
      cause = undefined;
      close?.();
      return render();
    }
    if (cause) {
      if (cause !== next) close?.();
      cause = next;
      return render();
    }
    // Not yet shown: shown once the cause has held long enough.
    const wait = next === 'browser' ? BROWSER_MS - (now - wentOffline) : RELAYS_MS - (now - since);
    if (wait > 0) return void (timer = setTimeout(draw, wait));
    cause = next;
    render();
  };
  const offline = (): void => ((wentOffline = performance.now()), draw());
  const offs = [engine.status.subscribe(draw)];
  window.addEventListener('offline', offline);
  window.addEventListener('online', draw);
  document.addEventListener('visibilitychange', draw);
  draw();
  return {
    render,
    dispose: () => {
      clearTimeout(timer);
      close?.();
      for (const off of offs) off();
      window.removeEventListener('offline', offline);
      window.removeEventListener('online', draw);
      document.removeEventListener('visibilitychange', draw);
      label.remove();
      mark.remove();
    },
  };
}
