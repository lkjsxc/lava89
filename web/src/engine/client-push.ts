import { getLang } from '../shared/i18n.ts';
import { kv } from '../shared/storage.ts';
import type { Engine } from './client.ts';
import type { Action } from './protocol.ts';

const KEY = 'push:devices';
const CHANGED = 'lkjstr-push-devices';
type Request = Extract<Action, { a: 'push.request' }>;
type Act = Engine['act'];
type Device = { endpoint: string; kinds: number[]; confirmed: boolean };

function devices(): Record<string, Device> {
  return (kv.get(KEY) ?? {}) as Record<string, Device>;
}

export const pushDevice = (account: string): Device | undefined => devices()[account];

function save(all: Record<string, Device>): void {
  if (!kv.persist(KEY, all)) throw new Error('push-storage');
  window.dispatchEvent(new Event(CHANGED));
}

export function pushDeviceChanges(render: () => void): () => void {
  const off = kv.onChanged((key) => {
    if (key === KEY) render();
  });
  window.addEventListener(CHANGED, render);
  return () => {
    window.removeEventListener(CHANGED, render);
    off();
  };
}

export function pushLock<T>(run: () => Promise<T>): Promise<T> {
  if (!navigator.locks) return Promise.reject(new Error('push-unsupported'));
  return navigator.locks.request('lkjstr-push-devices', run);
}

async function request(
  act: Act,
  account: string,
  mode: Request['mode'],
  payload: object,
): Promise<void> {
  const result = await act({ a: 'push.request', as: account, mode, body: JSON.stringify(payload) });
  if (!result.ok) throw new Error(result.error?.message ?? result.error?.code ?? 'push-network');
}

export async function registerPush(
  act: Act,
  account: string,
  subscription: PushSubscription,
  kinds: number[],
): Promise<void> {
  const { endpoint, keys } = subscription.toJSON();
  if (endpoint !== subscription.endpoint || !keys?.p256dh || !keys.auth)
    throw new Error('push-browser');
  const all = devices();
  const previous = all[account];
  if (previous && previous.endpoint !== endpoint) {
    await request(act, account, 'remove', { endpoint: previous.endpoint });
    delete all[account];
  }
  // A lost HTTP reply may still have committed. Keep the endpoint so off/remove
  // can revoke it even if this tab closes before confirming the request.
  if (!all[account]) {
    all[account] = { endpoint, kinds, confirmed: false };
    save(all);
  }
  await request(act, account, 'save', { endpoint, keys, kinds, language: getLang() });
  save({ ...all, [account]: { endpoint, kinds, confirmed: true } });
}

export async function testPush(act: Act, account: string): Promise<void> {
  const all = devices();
  const device = all[account];
  if (!device?.confirmed) throw new Error('push-missing');
  try {
    await request(act, account, 'test', { endpoint: device.endpoint });
  } catch (error) {
    if (error instanceof Error && error.message === 'push-missing')
      save({ ...all, [account]: { ...device, confirmed: false } });
    throw error;
  }
}

export async function removePush(act: Act, account: string): Promise<void> {
  const all = devices();
  const device = all[account];
  if (!device) return;
  const shared = Object.entries(all).some(
    ([key, other]) => key !== account && other.endpoint === device.endpoint,
  );
  const registration = await navigator.serviceWorker?.getRegistration('/');
  const subscription = await registration?.pushManager?.getSubscription();
  try {
    await request(act, account, 'remove', { endpoint: device.endpoint });
  } catch (error) {
    if (shared) throw error;
    // A locked signer or offline host can still revoke a device-exclusive
    // browser endpoint. The host removes it when the provider reports expiry.
  }
  if (!shared && subscription?.endpoint === device.endpoint) await subscription.unsubscribe();
  delete all[account];
  save(all);
}

export function removeAccountPush(
  act: Act,
  action: Extract<Action, { a: 'account.remove' }>,
  watch: Parameters<Act>[1],
): ReturnType<Act> {
  if (!pushDevice(action.pubkey) && !navigator.locks) return act(action, watch);
  return pushLock(async () => {
    await removePush(act, action.pubkey);
    return act(action, watch);
  }).catch(() => ({
    t: 'result',
    req: 'push-remove',
    ok: false,
    error: { code: 'push-remove' },
  }));
}
