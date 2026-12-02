// Disposable test-only NIP-07 signer; independent Node/OpenSSL NIP-44 v2 codec.
import assert from 'node:assert/strict';
import { createCipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { schnorr, secp256k1 } from '@noble/curves/secp256k1.js';

const hmac = (key, ...parts) => {
  const mac = createHmac('sha256', key);
  for (const part of parts) mac.update(part);
  return mac.digest();
};
function keys(secret, peer, nonce) {
  const shared = secp256k1.getSharedSecret(secret, Buffer.from('02' + peer, 'hex'));
  const prk = hmac('nip44-v2', shared.slice(1));
  const a = hmac(prk, nonce, Buffer.from([1]));
  const b = hmac(prk, a, nonce, Buffer.from([2]));
  const c = hmac(prk, b, nonce, Buffer.from([3]));
  return Buffer.concat([a, b, c]).subarray(0, 76);
}
const cipher = (key, data) =>
  createCipheriv(
    'chacha20',
    key.subarray(0, 32),
    Buffer.concat([Buffer.alloc(4), key.subarray(32, 44)]),
  ).update(data);
function padLength(n) {
  if (n <= 32) return 32;
  const next = 2 ** Math.ceil(Math.log2(n));
  const chunk = next <= 256 ? 32 : next / 8;
  return Math.ceil(n / chunk) * chunk;
}
export function fixtureCrypto(secret, op, peer, data) {
  if (op === 'encrypt') {
    const nonce = randomBytes(32);
    const key = keys(secret, peer, nonce);
    const text = Buffer.from(data);
    const padded = Buffer.alloc(2 + padLength(text.length));
    padded.writeUInt16BE(text.length);
    text.copy(padded, 2);
    const encrypted = cipher(key, padded);
    return Buffer.concat([
      Buffer.from([2]),
      nonce,
      encrypted,
      hmac(key.subarray(44), nonce, encrypted),
    ]).toString('base64');
  }
  const encoded = Buffer.from(data, 'base64');
  assert.equal(encoded[0], 2);
  const nonce = encoded.subarray(1, 33);
  const encrypted = encoded.subarray(33, -32);
  const key = keys(secret, peer, nonce);
  assert.ok(timingSafeEqual(encoded.subarray(-32), hmac(key.subarray(44), nonce, encrypted)));
  const padded = cipher(key, encrypted);
  const size = padded.readUInt16BE();
  assert.equal(padded.length, 2 + padLength(size));
  return padded.subarray(2, 2 + size).toString();
}
export function fixtureSign(secret, event) {
  const digest = createHash('sha256')
    .update(
      JSON.stringify([0, event.pubkey, event.created_at, event.kind, event.tags, event.content]),
    )
    .digest();
  assert.equal(event.pubkey, Buffer.from(schnorr.getPublicKey(secret)).toString('hex'));
  return {
    ...event,
    id: digest.toString('hex'),
    sig: Buffer.from(schnorr.sign(digest, secret)).toString('hex'),
  };
}
export async function installSyncSigner(ctx, secret, pubkey, mode) {
  await ctx.exposeFunction('syncFixtureCrypto', (op, peer, data) =>
    fixtureCrypto(secret, op, peer, data),
  );
  await ctx.exposeFunction('syncFixtureSign', (event) => fixtureSign(secret, event));
  await ctx.addInitScript(
    ({ pubkey, mode }) => {
      const count = (method) => {
        const key = 'sync-fixture-calls';
        const calls = JSON.parse(sessionStorage.getItem(key) ?? '{}');
        calls[method] = (calls[method] ?? 0) + 1;
        sessionStorage.setItem(key, JSON.stringify(calls));
      };
      const crypt = (op) => async (peer, data) => {
        count(op);
        if (mode === 'denied') throw new Error('user denied');
        return window.syncFixtureCrypto(op, peer, data);
      };
      window.nostr = {
        getPublicKey: async () => (count('getPublicKey'), pubkey),
        signEvent: (event) => (count('signEvent'), window.syncFixtureSign(event)),
        ...(mode === 'unsupported'
          ? {}
          : { nip44: { encrypt: crypt('encrypt'), decrypt: crypt('decrypt') } }),
      };
    },
    { pubkey, mode },
  );
}
