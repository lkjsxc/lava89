import {
  pushDevice,
  pushDeviceChanges,
  pushLock,
  registerPush,
  removePush,
  testPush,
} from '../engine/client-push.ts';
import { h } from '../shared/h.ts';
import { both, type Key, t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { appleMobile, runningInstalled } from '../shared/install-app.ts';
import { createSignal } from '../shared/signal.ts';
import { PUSH_TYPES } from './notification-types.ts';
import type { ViewEnv } from './registry.ts';
import { type Entry, frame, searchText } from './settings-entry.ts';

const ready = createSignal<ServiceWorkerRegistration | undefined>(undefined);
let awaitingShell = false;

function watchShell(update: (reg: ServiceWorkerRegistration) => void): () => void {
  const workers = navigator.serviceWorker;
  if (!workers) return () => {};
  if (!awaitingShell) {
    awaitingShell = true;
    void workers.ready.then(
      (registration) => ready.set(registration),
      () => {
        awaitingShell = false;
      },
    );
  }
  const registration = ready.get();
  if (registration) update(registration);
  return ready.subscribe((reg) => {
    if (reg) update(reg);
  });
}

const kinds = PUSH_TYPES.flatMap(([, , list]) => [...list]);
const brave = () => 'brave' in navigator && !/Android|Mobile/i.test(navigator.userAgent);
const native = () => (globalThis as { __LKJSTR_NATIVE__?: boolean }).__LKJSTR_NATIVE__;
const failureKeys: Partial<Record<string, Key>> = {
  'push-account-limit': 'push.accountLimit',
  'push-device-limit': 'push.deviceLimit',
  'push-storage': 'push.storage',
  'push-busy': 'push.busy',
  'push-missing': 'push.missing',
  'signer-missing': 'error.signer-missing',
  'signer-refused': 'error.signer-refused',
  'signer-timeout': 'push.failed',
};

async function hostKey(): Promise<ArrayBuffer | undefined> {
  try {
    const response = await fetch('/push/key', {
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok || !response.headers.get('content-type')?.startsWith('application/json'))
      return;
    const { key } = await response.json();
    if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{87}$/.test(key)) return;
    const bytes = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) =>
      c.charCodeAt(0),
    );
    if (bytes[0] === 4 && bytes.length === 65) return bytes.buffer;
  } catch {
    // A static host can return an offline error or its HTML fallback.
  }
}

export function pushEntry(env: ViewEnv, changed: () => void) {
  const group = t('view.notifications');
  const title = t('push.title');
  let key: ArrayBuffer | undefined;
  let registration: ServiceWorkerRegistration | undefined;
  let subscription: PushSubscription | null = null;
  let loaded = false;
  let busy = false;
  let disposed = false;
  let status: Key | undefined;
  let lastAccount = '';
  let reading = 0;
  let unwatchShell: (() => void) | undefined;

  const account = () => env.engine.me();
  const signedIn = () =>
    env.engine.accounts.get().accounts.find((a) => a.author.pubkey === account());
  const lock = (run: () => Promise<void>) => pushLock(run);
  const feedback = h('div', { class: 'muted', role: 'status' });
  const testFeedback = h('span', { class: 'muted', role: 'status' });
  const toggle = h('input', {
    type: 'checkbox',
    onchange: () => {
      const who = account();
      if (!toggle.checked) {
        void perform(() => lock(() => removePush(env.engine.act, who)));
        return;
      }
      const manager = registration?.pushManager;
      if (!key || !manager || !who) return;
      // Calling subscribe in the change handler preserves Safari's user gesture.
      const choice =
        subscription?.options?.applicationServerKey &&
        new Uint8Array(subscription.options.applicationServerKey).some(
          (v, i) => v !== new Uint8Array(key as ArrayBuffer)[i],
        )
          ? Promise.reject(new Error('push-browser'))
          : subscription
            ? Promise.resolve(subscription)
            : manager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      void perform(async () => {
        const current = await choice.catch(() => {
          throw new Error('push-browser');
        });
        await lock(async () => {
          if (!env.engine.accounts.get().accounts.some((a) => a.author.pubkey === who))
            throw new Error('signed-out');
          await registerPush(env.engine.act, who, current, pushDevice(who)?.kinds ?? kinds);
        });
      });
    },
  });
  toggle.setAttribute('aria-label', title);
  const picks = PUSH_TYPES.map(([glyph, word, values]) => {
    const control = h('input', {
      type: 'checkbox',
      onchange: () => {
        const next = picks.filter((p) => p.control.checked).flatMap((p) => [...p.values]);
        const who = account();
        const current = subscription;
        if (current)
          void perform(() => lock(() => registerPush(env.engine.act, who, current, next)));
      },
    });
    return {
      control,
      values,
      node: h('label', { class: 'scheck' }, control, icon(glyph), h('span', null, t(word))),
    };
  });
  const test = h(
    'button',
    {
      class: 'btn',
      onclick: () => {
        const who = account();
        void perform(() => lock(() => testPush(env.engine.act, who)), 'push.sent');
      },
    },
    t('push.test'),
  );
  const options = h('div', { class: 'actions push-kinds' }, ...picks.map((p) => p.node));
  const testRow = h('div', { class: 'actions push-test' }, test, testFeedback);
  const node = frame(group, title, toggle, feedback, options, testRow);
  node.dataset.entry = 'push';
  const entry: Entry = {
    group,
    node,
    text: searchText(
      both('view.notifications'),
      both('push.title'),
      ...PUSH_TYPES.map(([, word]) => both(word)),
    ),
    sync: () => !!pushDevice(account())?.confirmed,
  };

  const available = () => !!key && (env.engine.info.get()?.version ?? 0) >= 20;
  const reason = (): Key | undefined => {
    if (appleMobile() && !runningInstalled()) return 'push.ios';
    if (globalThis.Notification?.permission === 'denied') return 'push.denied';
    const user = signedIn();
    if (env.engine.accountState?.get().phase === 'loading') return 'push.loading';
    if (!user) return 'push.signedOut';
    if (user.signer === 'none') return 'push.readOnly';
    if (user.locked) return 'push.locked';
    if (
      !globalThis.PushManager ||
      !globalThis.Notification ||
      !navigator.locks ||
      !navigator.serviceWorker
    )
      return brave() ? 'push.brave' : 'push.unsupported';
    if (!registration || !loaded) return 'push.loading';
  };

  function draw(): void {
    if (disposed) return;
    if (lastAccount !== account()) {
      lastAccount = account();
      status = undefined;
    }
    const device = pushDevice(account());
    const blocked = reason();
    const on = !blocked && !!device?.confirmed && device.endpoint === subscription?.endpoint;
    toggle.checked = on;
    toggle.disabled = busy || !!blocked || !available();
    options.hidden = !on;
    testRow.hidden = !on;
    for (const { control, values } of picks) {
      control.checked = values.every((kind) => device?.kinds.includes(kind));
      control.disabled = busy;
    }
    test.disabled = busy;
    const line =
      blocked ?? (busy ? 'push.working' : status) ?? (!on && brave() ? 'push.brave' : undefined);
    const message = line ? t(line) : '';
    feedback.hidden = on || !line;
    feedback.textContent = on ? '' : message;
    testFeedback.textContent = on ? message : '';
    changed();
  }

  async function refresh(): Promise<void> {
    if (!registration?.pushManager) return;
    const seq = ++reading;
    const result = await registration.pushManager.getSubscription().catch(() => null);
    if (disposed || seq !== reading) return;
    subscription = result;
    loaded = true;
    draw();
  }

  async function perform(run: () => Promise<void>, success?: Key): Promise<void> {
    if (busy) return;
    busy = true;
    draw();
    const who = account();
    let line = success;
    try {
      await run();
    } catch (error) {
      const code = error instanceof Error ? error.message : '';
      line =
        failureKeys[code] ?? (code === 'push-browser' && brave() ? 'push.brave' : 'push.failed');
    } finally {
      if (account() === who) status = line;
      busy = false;
      await refresh();
      draw();
    }
  }

  if (typeof __REAL_ENGINE__ !== 'undefined' && __REAL_ENGINE__ && !native()) {
    void hostKey().then((value) => {
      if (disposed) return;
      key = value;
      draw();
      if (key)
        unwatchShell = watchShell((active) => {
          registration = active;
          void refresh();
        });
    });
  }
  const offDevice = pushDeviceChanges(draw);
  const offAccount = env.engine.accounts.subscribe(draw);
  const offPhase = env.engine.accountState?.subscribe(draw);
  window.addEventListener('focus', refresh);
  return {
    entry,
    available,
    dispose: () => {
      disposed = true;
      unwatchShell?.();
      offDevice();
      offAccount();
      offPhase?.();
      window.removeEventListener('focus', refresh);
    },
  };
}
