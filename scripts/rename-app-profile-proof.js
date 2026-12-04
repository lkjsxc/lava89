const mode = new URL(location.href).searchParams.get('mode');
const expectedSettings = JSON.stringify({ language: 'ja', fixture: true });
const expectedDraft = JSON.stringify({ text: 'fixture draft' });
const expectedAccount = JSON.stringify({ fixture: 'account' });
const nonce = new Uint8Array(12);
const bytes = new TextEncoder().encode('wallet fixture');
function open() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('lkjstr-wasm', 3);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('kv');
      request.result.createObjectStore('events', { keyPath: 'id' }).createIndex('created_at', 'created_at');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
function complete(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = tx.onerror = () => reject(tx.error);
  });
}
async function seed() {
  localStorage.setItem('lkjstr:settings', expectedSettings);
  localStorage.setItem('lkjstr:view:fixture', expectedDraft);
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, bytes);
  const db = await open();
  const tx = db.transaction('kv', 'readwrite');
  const done = complete(tx);
  const kv = tx.objectStore('kv');
  kv.put(expectedAccount, 'engine-accounts');
  kv.put(expectedDraft, 'fixture-draft');
  kv.put(key, 'wallet-sealing-key-v1');
  kv.put(sealed, 'fixture-wallet');
  await done;
  db.close();
  return true;
}
async function read() {
  const db = await open();
  const tx = db.transaction('kv');
  const done = complete(tx);
  const kv = tx.objectStore('kv');
  const account = kv.get('engine-accounts');
  const draft = kv.get('fixture-draft');
  const key = kv.get('wallet-sealing-key-v1');
  const sealed = kv.get('fixture-wallet');
  await done;
  db.close();
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, key.result, sealed.result);
  return localStorage.getItem('lkjstr:settings') === expectedSettings &&
    localStorage.getItem('lkjstr:view:fixture') === expectedDraft &&
    account.result === expectedAccount && draft.result === expectedDraft &&
    !key.result.extractable && new TextDecoder().decode(plain) === 'wallet fixture';
}
async function run() {
  if (mode === 'seed') return seed();
  if (mode === 'read') return read();
  if (mode === 'fresh') return localStorage.getItem('lkjstr:settings') === null && !(await indexedDB.databases()).some(d => d.name === 'lkjstr-wasm');
  if (mode === 'link') return new URL(location.href).searchParams.get('path') === 'cold-link';
  return false;
}
run().then(ok => globalThis.__TAURI_INTERNALS__.invoke('profile_proof', { ok }), () => globalThis.__TAURI_INTERNALS__.invoke('profile_proof', { ok: false }));
