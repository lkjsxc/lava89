// Dedicated transport: no SharedWorker, account discovery, app settings or default relays.
import init, { start_library } from './lava89_engine.js';

let handle, timer, pendingSave, releaseLock, stopped = false;
const emit = value => self.postMessage(value);
async function lockStorage(name) {
  if (!navigator.locks) throw new Error('IndexedDB storage requires Web Locks');
  await new Promise((resolve, reject) => {
    navigator.locks.request('lava89lib:' + name, { ifAvailable: true }, lock => {
      if (!lock) { reject(new Error('storage namespace is already in use')); return; }
      return new Promise(release => { releaseLock = release; resolve(); });
    }).catch(reject);
  });
}
function save() {
  if (!pendingSave) pendingSave = handle.persist().catch(error => {
    emit({ t: 'storage-error', message: String(error) });
  }).finally(() => { pendingSave = undefined; });
  return pendingSave;
}
async function stop() {
  if (stopped) return;
  stopped = true;
  clearInterval(timer);
  // Stop socket activity before the final bounded write. The main thread has
  // a termination fallback if startup/storage is blocked.
  if (handle) {
    handle.quiesce();
    if (pendingSave) await pendingSave;
    await save();
    handle.stop();
    handle.free();
    handle = undefined;
  }
  releaseLock?.();
  emit({ t: 'closed' });
  self.close();
}
let turns = 0;
self.onmessage = async ({ data }) => {
  try {
    if (data.t === 'init' && !handle && !stopped) {
      if (data.storage) await lockStorage(data.storage);
      await init({ module_or_path: data.module ?? new URL('./lava89_engine_bg.wasm', import.meta.url) });
      handle = await start_library(data.storage, emit, data.budgets ?? {});
      if (data.auth !== undefined) handle.post({ t: 'auth-init', req: 'init', pubkey: data.auth });
      handle.post({ t: 'relays', req: 'init', relays: data.relays });
      timer = setInterval(() => {
        if (stopped) return;
        handle.tick();
        if (++turns % 10 === 0 && data.storage) void save();
      }, 100);
    } else if (data.t === 'close') await stop();
    else if (!stopped && handle) handle.post(data);
  } catch (error) {
    emit({ t: 'fatal', message: String(error) });
    await stop();
  }
};
