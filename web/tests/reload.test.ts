import { runInNewContext } from 'node:vm';
import { afterEach, expect, it, vi } from 'vitest';
import { shellPush } from '../scripts/shell-push.ts';
import { newerRelease, reloadPage } from '../src/shared/reload.ts';

const key = 'lava89:reload-request';
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  sessionStorage.clear();
  localStorage.clear();
});

it('requires a canonical, strictly newer release, independent of shell digest', () => {
  for (const candidate of ['0.4.207', '0.4.206', '0.3.999', '0.4.0208', '0.4.208-dev', 'unknown'])
    expect(newerRelease('0.4.207', candidate)).toBe(false);
  for (const candidate of ['0.4.1000', '0.5.0', '1.0.0'])
    expect(newerRelease('0.4.207', candidate)).toBe(true);
  expect(newerRelease('unknown', '0.4.208')).toBe(false);
});

it('records explicit boot retries before navigation and tolerates denied storage', () => {
  const reload = vi.fn();
  vi.stubGlobal('location', { reload });
  reloadPage('boot-retry');
  expect(localStorage.getItem(key)).toContain('"reason":"boot-retry"');
  expect(sessionStorage.getItem(key)).toEqual(localStorage.getItem(key));
  const denied = {
    setItem() {
      throw new Error('quota');
    },
  };
  vi.stubGlobal('localStorage', denied);
  vi.stubGlobal('sessionStorage', denied);
  reloadPage('shell-update', '0.4.208');
  expect(reload).toHaveBeenCalledTimes(2);
});

it('distinguishes a tab request from other tabs and only copies validated fields', async () => {
  const record = {
    at: 123,
    reason: 'shell-update',
    from: '0.4.207',
    to: '0.4.208',
    text: 'private',
  };
  sessionStorage.setItem(key, JSON.stringify(record));
  localStorage.setItem(key, JSON.stringify({ ...record, at: 124, reason: 'boot-retry' }));
  vi.stubGlobal('document', { wasDiscarded: true });
  vi.resetModules();
  const { reloadReport } = await import('../src/shared/reload.ts');
  expect(reloadReport()).toContain('discarded=true');
  expect(reloadReport()).toMatch(/tab reload request=.*shell-update 0.4.207 -> 0.4.208/);
  expect(reloadReport()).toMatch(/latest origin reload request=.*boot-retry/);
  expect(reloadReport()).not.toContain('private');
  expect(sessionStorage.getItem(key)).toBeNull();
  localStorage.setItem(key, JSON.stringify({ ...record, reason: 'private' }));
  vi.resetModules();
  expect((await import('../src/shared/reload.ts')).reloadReport()).not.toContain('request=');
});

it('opens the push destination separately when an existing page misses its reply deadline', async () => {
  vi.useFakeTimers();
  const app = {
    url: 'https://example.test/',
    focus: async () => app,
    postMessage: vi.fn(),
    navigate: vi.fn(),
  };
  const clients = { matchAll: async () => [app], openWindow: vi.fn() };
  let clicked!: (event: object) => void;
  const self = {
    location: { origin: 'https://example.test' },
    clients,
    addEventListener(name: string, fn: typeof clicked) {
      if (name === 'notificationclick') clicked = fn;
    },
  };
  runInNewContext(shellPush, { self, URL, MessageChannel, setTimeout, clearTimeout });
  let result!: Promise<void>;
  clicked({
    notification: { tag: 'lkjstr-push', data: { path: '/messages' }, close() {} },
    waitUntil(p: Promise<void>) {
      result = p;
    },
  });
  await vi.advanceTimersByTimeAsync(1000);
  await result;
  expect(app.postMessage).toHaveBeenCalledOnce();
  expect(app.navigate).not.toHaveBeenCalled();
  expect(clients.openWindow).toHaveBeenCalledWith('/messages');
});

it('drops deferred updates and late identity replies when the controller changes', async () => {
  vi.useFakeTimers();
  vi.resetModules();
  // Vitest defines __VERSION__ as "test". Use the production comparison with a numbered page.
  const log = await import('../src/shared/reload.ts');
  vi.spyOn(log, 'newerRelease').mockImplementation((_, candidate) =>
    newerRelease('0.4.207', candidate),
  );
  const reload = vi.spyOn(log, 'reloadPage').mockImplementation(() => {});
  const registration = Object.assign(new EventTarget(), { active: {} });
  const workers = Object.assign(new EventTarget(), {
    controller: {},
    ready: Promise.resolve(registration),
    register: async () => registration,
  });
  const page = new EventTarget();
  vi.stubGlobal('window', page);
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('navigator', { serviceWorker: workers });
  type Port = { onmessage: (event: { data: unknown }) => void };
  vi.stubGlobal('MessageChannel', function channel() {
    const port = { close: vi.fn() };
    return { port1: port, port2: port };
  });
  const change = () => {
    let reply!: (release: string) => void;
    workers.controller = {
      postMessage(_: unknown, [port]: [Port]) {
        reply = (release) => port.onmessage({ data: { release, build: 'a'.repeat(24) } });
      },
    };
    workers.dispatchEvent(new Event('controllerchange'));
    return reply;
  };
  const { installShell } = await import('../src/engine/offline-shell.ts');
  // An engine that never became ready is the one page that reloads by itself (to repair it).
  installShell(() => false, vi.fn(), { get: () => false, subscribe: () => () => {} });
  change()('0.4.208');
  const late = change();
  change()('0.4.207');
  late('0.4.209');
  await vi.advanceTimersByTimeAsync(6000);
  expect(reload).not.toHaveBeenCalled();
  const timeout = change();
  await vi.advanceTimersByTimeAsync(5001);
  timeout('0.4.210');
  change()('broken');
  expect(reload).not.toHaveBeenCalled();
  change()('0.4.211');
  expect(reload).toHaveBeenCalledExactlyOnceWith('shell-update', '0.4.211');
  page.dispatchEvent(new Event('pagehide'));
  expect(vi.getTimerCount()).toBe(0);
});

it('never reloads a ready session by itself and offers the confirmed update once', async () => {
  vi.useFakeTimers();
  vi.resetModules();
  const log = await import('../src/shared/reload.ts');
  vi.spyOn(log, 'newerRelease').mockImplementation((_, candidate) =>
    newerRelease('0.4.207', candidate),
  );
  const reload = vi.spyOn(log, 'reloadPage').mockImplementation(() => {});
  const registration = Object.assign(new EventTarget(), { active: {}, update: async () => {} });
  const workers = Object.assign(new EventTarget(), {
    controller: {},
    ready: Promise.resolve(registration),
    register: async () => registration,
  });
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('navigator', { serviceWorker: workers });
  type Port = { onmessage: (event: { data: unknown }) => void };
  vi.stubGlobal('MessageChannel', function channel() {
    const port = { close: vi.fn() };
    return { port1: port, port2: port };
  });
  const { installShell } = await import('../src/engine/offline-shell.ts');
  const notice = vi.fn<(reload: () => void) => void>();
  installShell(() => false, notice, { get: () => true, subscribe: () => () => {} });
  workers.controller = {
    postMessage(_: unknown, [port]: [Port]) {
      port.onmessage({ data: { release: '0.4.208', build: 'a'.repeat(24) } });
    },
  };
  workers.dispatchEvent(new Event('controllerchange'));
  // A reader looking at one note for minutes is not idle enough to lose the page.
  await vi.advanceTimersByTimeAsync(20 * 60_000);
  document.dispatchEvent(new Event('visibilitychange'));
  await vi.advanceTimersByTimeAsync(60_000);
  expect(reload).not.toHaveBeenCalled();
  expect(notice).toHaveBeenCalledTimes(1);
  notice.mock.calls[0]?.[0]();
  expect(reload).toHaveBeenCalledExactlyOnceWith('shell-update', '0.4.208');
});
