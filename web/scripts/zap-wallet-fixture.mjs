// A fake Nostr Wallet Connect wallet on the fixture's own socket server. It counts every payment it is asked for.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { schnorr, secp256k1 } from '@noble/curves/secp256k1.js';

const hex = (bytes) => Buffer.from(bytes).toString('hex');
const service = Buffer.alloc(32, 21);
const client = Buffer.alloc(32, 22);
const peer = hex(schnorr.getPublicKey(service));
const key = secp256k1
  .getSharedSecret(service, Buffer.from(`02${hex(schnorr.getPublicKey(client))}`, 'hex'))
  .slice(1, 33);
const decrypt = (text) => {
  const [data, iv] = text.split('?iv=').map((part) => Buffer.from(part, 'base64'));
  const cipher = createDecipheriv('aes-256-cbc', key, iv);
  return JSON.parse(Buffer.concat([cipher.update(data), cipher.final()]).toString());
};
const encrypt = (value) => {
  const iv = randomBytes(16);
  const cipher = createCipheriv('aes-256-cbc', key, iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
  return `${data.toString('base64')}?iv=${iv.toString('base64')}`;
};
function sign(kind, content, tags) {
  const created_at = Math.floor(Date.now() / 1000);
  const id = createHash('sha256')
    .update(JSON.stringify([0, peer, created_at, kind, tags, content]))
    .digest('hex');
  const sig = hex(schnorr.sign(Buffer.from(id, 'hex'), service));
  return { id, pubkey: peer, created_at, kind, tags, content, sig };
}

/** `mode`: pay, refuse, drop (hang up on the command), hangup (hang up on the read), down, late (upgrade when released). */
export function fakeWallet() {
  const wallet = { mode: 'pay', paid: [], dials: 0, release: () => {} };
  wallet.uri = (relay) =>
    `nostr+walletconnect://${peer}?relay=${encodeURIComponent(relay)}&secret=${hex(client)}`;
  wallet.admit = (accept) => {
    wallet.dials++;
    if (wallet.mode === 'down') accept(false, 503);
    else if (wallet.mode === 'late') wallet.release = () => accept(true);
    else accept(true);
  };
  wallet.serve = (socket) => {
    const send = (data) => socket.readyState === 1 && socket.send(JSON.stringify(data));
    let read;
    socket.on('message', (frame) => {
      const [command, value, filter] = JSON.parse(frame);
      if (command === 'REQ' && filter.kinds.includes(13194)) {
        send(['EVENT', value, sign(13194, 'pay_invoice', [])]);
        send(['EOSE', value]);
      } else if (command === 'REQ') {
        read = value;
        if (wallet.mode === 'hangup') socket.terminate();
      } else if (command === 'EVENT') {
        const { method, params } = decrypt(value.content);
        if (method !== 'pay_invoice') return;
        wallet.paid.push(params.invoice);
        if (wallet.mode === 'drop') return socket.terminate();
        const answer =
          wallet.mode === 'refuse'
            ? { error: { code: 'OTHER', message: 'fixture' }, result: null }
            : { error: null, result: { preimage: '07'.repeat(32) } };
        const tags = [
          ['p', value.pubkey],
          ['e', value.id],
        ];
        send([
          'EVENT',
          read,
          sign(23195, encrypt({ result_type: 'pay_invoice', ...answer }), tags),
        ]);
      }
    });
  };
  return wallet;
}

/** Keeps the app's own payment message, so a check can send it to the engine a second time, past the interface. */
export function watchPayments() {
  for (const type of [Worker, MessagePort]) {
    const post = type.prototype.postMessage;
    type.prototype.postMessage = function (message, ...rest) {
      if (message?.action?.a === 'wallet.pay')
        window.payAgain = () =>
          new Promise((done) => {
            const req = `again-${Math.random()}`;
            this.addEventListener('message', ({ data }) => {
              for (const row of [data].flat()) if (row?.req === req) done(row);
            });
            post.call(this, { ...message, req });
          });
      return post.call(this, message, ...rest);
    };
  }
}
