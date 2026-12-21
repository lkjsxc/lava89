import { isRelease, newerRelease, reloadPage } from '../shared/reload.ts';

type Readiness = { get(): unknown; subscribe(fn: (value: unknown) => void): () => void };

// Optional shell caching has no account access and cannot interrupt startup.
const bootController = globalThis.navigator?.serviceWorker?.controller;
const CHECK_INTERVAL_MS = 5 * 60_000;
const CHECK_THROTTLE_MS = 60_000;
const RELOAD_IDLE_MS = 5_000;

/** `notice(reload)` offers a confirmed update to a running session; only the reader's press reloads it. */
export function installShell(
  hasDraft: () => boolean,
  notice: (reload: () => void) => void,
  ready: Readiness,
): void {
  if (!('serviceWorker' in navigator) || !globalThis.isSecureContext) return;
  const workers = navigator.serviceWorker;
  let controller = bootController;
  let installed = Boolean(controller);
  let registration: ServiceWorkerRegistration | undefined;
  let lastCheck = -Infinity;
  let lastActivity = performance.now();
  let pending: string | undefined;
  let cancelProbe: (() => void) | undefined;
  let needsProbe = false;
  let notified = false;
  let reloading = false;
  let disposed = false;
  let paused = false;
  let registering = false;
  let failures = 0;
  let wake: ReturnType<typeof setTimeout> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let periodic: ReturnType<typeof setInterval> | undefined;
  let disposeReady: (() => void) | undefined;
  let unwatch = (): void => {};
  const active = () => !disposed && !paused && document.visibilityState === 'visible';
  const apply = (): void => {
    clearTimeout(wake);
    if (!pending || !active() || reloading || workers.controller !== controller) return;
    // A running session keeps its document (owner Post 346460: unexpected reloads while reading). The handoff
    // still serves its assets, and the next launch or reload opens the new release; the notice offers it now.
    if (ready.get()) {
      if (notified) return;
      notified = true;
      const to = pending;
      notice(() => {
        reloading = true;
        reloadPage('shell-update', to);
      });
      return;
    }
    // An engine that never became ready has nothing to lose, and the update may repair it: reload once idle.
    const editing = document.activeElement?.matches(
      'textarea, input:not([type="checkbox"], [type="radio"], [type="button"]), [contenteditable="true"]',
    );
    const busy = hasDraft() || editing;
    const remaining = RELOAD_IDLE_MS - (performance.now() - lastActivity);
    if (busy || remaining > 0) {
      wake = setTimeout(apply, busy ? RELOAD_IDLE_MS : remaining);
      return;
    }
    reloading = true;
    reloadPage('shell-update', pending);
  };
  // A controller change can be a repack of this release, or supersede an update while idle.
  // Only the current controller's private reply may arm a reload. Retry silence on the next check.
  const probe = (): void => {
    if (!needsProbe || !controller || cancelProbe || disposed || paused) return;
    const target = controller;
    const channel = new MessageChannel();
    const close = (): void => {
      clearTimeout(timer);
      channel.port1.close();
      channel.port2.close();
      cancelProbe = undefined;
    };
    const timer = setTimeout(close, 5000);
    cancelProbe = close;
    channel.port1.onmessage = ({ data }) => {
      if (cancelProbe !== close) return;
      close();
      if (
        target !== workers.controller ||
        !isRelease(data?.release) ||
        typeof data.build !== 'string' ||
        !/^[a-f0-9]{24}$/.test(data.build)
      )
        return;
      needsProbe = false;
      if (!newerRelease(__VERSION__, data.release)) return;
      pending = data.release;
      apply();
    };
    try {
      target.postMessage({ k: 'lkjstr-shell-identity' }, [channel.port2]);
    } catch {
      close();
    }
  };
  const activated = (): void => {
    if (disposed) return;
    const next = workers.controller;
    if (next === controller) return;
    cancelProbe?.();
    clearTimeout(wake);
    pending = undefined;
    notified = false;
    needsProbe = Boolean(next && installed); // First installation leaves the document in place.
    installed ||= Boolean(next);
    controller = next;
    failures = 0;
    probe();
  };
  const retryLater = (): void => {
    if (disposed) return;
    failures = Math.min(failures + 1, 6);
    clearTimeout(retry);
    retry = undefined;
    if (active()) retry = setTimeout(register, Math.min(1000 * 2 ** (failures - 1), 30_000));
  };
  const watch = (registered: ServiceWorkerRegistration): void => {
    unwatch();
    let installing: ServiceWorker | null = null;
    const offer = (): void => {
      if (!disposed) registered.waiting?.postMessage({ k: 'lkjstr-shell-takeover' });
    };
    const failed = (): void => {
      if (disposed || registration !== registered || registered.active || registered.waiting)
        return;
      registration = undefined;
      unwatch();
      unwatch = () => {};
      retryLater();
    };
    const changed = (): void => {
      if (disposed || registration !== registered) return;
      offer();
      if (installing?.state === 'installed' || installing?.state === 'activated') failures = 0;
      if (installing?.state === 'activated') installed ||= Boolean(registered.active);
      if (
        installing?.state === 'redundant' &&
        (!registered.installing || registered.installing === installing)
      )
        failed();
    };
    const updated = (): void => {
      installing?.removeEventListener('statechange', changed);
      installing = registered.installing;
      installing?.addEventListener('statechange', changed);
      changed();
      if (!registered.active && !registered.waiting && !registered.installing) failed();
    };
    registered.addEventListener('updatefound', updated);
    unwatch = () => {
      registered.removeEventListener('updatefound', updated);
      installing?.removeEventListener('statechange', changed);
    };
    updated();
    if (registered.active || registered.waiting) failures = 0;
  };
  const register = (): void => {
    if (registration || registering || !active() || (!bootController && !ready.get())) return;
    clearTimeout(retry);
    retry = undefined;
    registering = true;
    void workers
      .register('/sw.js', { scope: '/', updateViaCache: 'none' })
      .then((registered) => {
        if (disposed) return;
        registration = registered;
        // register() already checks the script: do not immediately download it again.
        lastCheck = performance.now();
        installed ||= Boolean(registered.active);
        watch(registered);
      })
      .catch(retryLater)
      .finally(() => {
        registering = false;
      });
  };
  const check = (): void => {
    if (
      !registration ||
      (!registration.active && !registration.waiting) ||
      !active() ||
      performance.now() - lastCheck < CHECK_THROTTLE_MS
    )
      return;
    lastCheck = performance.now();
    void registration.update().catch(() => {});
  };
  const resume = (): void => {
    if (!active()) {
      clearTimeout(retry);
      retry = undefined;
      return;
    }
    activated();
    probe();
    if (registration) check();
    else register();
    apply();
  };
  const activity = (event: Event): void => {
    if (event.type === 'pointermove' && !(event as PointerEvent).buttons) return;
    lastActivity = performance.now();
  };
  const activities = ['pointerdown', 'pointermove', 'keydown', 'input', 'wheel'];
  const start = (): void => {
    if (disposed) return;
    paused = false;
    periodic ??= setInterval(resume, CHECK_INTERVAL_MS);
    resume();
  };
  const hide = (event: PageTransitionEvent): void => {
    paused = true;
    cancelProbe?.();
    clearInterval(periodic);
    clearTimeout(wake);
    clearTimeout(retry);
    periodic = undefined;
    retry = undefined;
    if (event.persisted) return;
    disposed = true;
    disposeReady?.();
    unwatch();
    for (const type of activities) window.removeEventListener(type, activity, true);
    document.removeEventListener('visibilitychange', resume);
    window.removeEventListener('focus', resume);
    window.removeEventListener('online', resume);
    window.removeEventListener('pageshow', start);
    window.removeEventListener('pagehide', hide);
    workers.removeEventListener('controllerchange', activated);
  };
  for (const type of activities)
    window.addEventListener(type, activity, { capture: true, passive: true });
  document.addEventListener('visibilitychange', resume);
  window.addEventListener('focus', resume);
  window.addEventListener('online', resume);
  window.addEventListener('pageshow', start);
  window.addEventListener('pagehide', hide);
  workers.addEventListener('controllerchange', activated);
  // One unresolved ready observer per page, even across repeated registration failures.
  void workers.ready.then((ready) => {
    if (!disposed) installed ||= Boolean(ready.active);
  });
  // Controlled clients can discover repair updates even if their old engine never becomes ready.
  if (!bootController && !ready.get())
    disposeReady = ready.subscribe((value) => {
      if (!value) return;
      disposeReady?.();
      disposeReady = undefined;
      register();
    });
  activated();
  start();
}
