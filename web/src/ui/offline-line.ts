// One calm line at the very top of the app while lkjstr cannot reach the network (owner, 2026-11-29): the browser
// says it is offline, or no relay has been connected for a while. It sits above the top bar in the flow, so it covers
// nothing; it comes and goes once per outage rather than flickering, and leaves the moment a connection returns.
import type { Engine } from '../engine/client.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';

/** The browser's word is quick to settle; a short blip of it is not an outage. */
const BROWSER_MS = 2_000;
/** Relays connect one by one at start and after a return to the page: this long with none at all is an outage. */
const RELAYS_MS = 10_000;

export function mountOfflineLine(
  app: HTMLElement,
  before: HTMLElement,
  engine: Engine,
): () => void {
  const words = h('span');
  const el = h('div', { class: 'offline', role: 'status', hidden: true }, words);
  app.insertBefore(el, before);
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
    const cause = why();
    if (cause !== 'relays' || document.hidden) since = now;
    if (!cause) return void (el.hidden = true);
    if (!el.hidden) return void (words.textContent = t(`offline.${cause}`));
    // Not yet shown: shown once the cause has held long enough.
    const wait = cause === 'browser' ? BROWSER_MS - (now - wentOffline) : RELAYS_MS - (now - since);
    if (wait > 0) return void (timer = setTimeout(draw, wait));
    words.textContent = t(`offline.${cause}`);
    el.hidden = false;
  };
  const offline = (): void => ((wentOffline = performance.now()), draw());
  const offs = [engine.status.subscribe(draw)];
  window.addEventListener('offline', offline);
  window.addEventListener('online', draw);
  document.addEventListener('visibilitychange', draw);
  draw();
  return () => {
    clearTimeout(timer);
    for (const off of offs) off();
    window.removeEventListener('offline', offline);
    window.removeEventListener('online', draw);
    document.removeEventListener('visibilitychange', draw);
    el.remove();
  };
}
