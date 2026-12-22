import { afterEach, expect, it } from 'vitest';
import { writeRelayCache } from '../src/engine/write-relay-cache.ts';
import { rememberAccounts, rememberedAccounts } from '../src/shared/face.ts';
import { note } from './public-snapshots-support.ts';

const accounts = Array.from({ length: 41 }, (_, index) => {
  const pubkey = index.toString(16).padStart(64, '0');
  return {
    author: { ...note().author, pubkey },
    signer: 'local' as const,
    encrypted: true,
    locked: false,
    unread: 8,
    writeRelays: {
      id: pubkey,
      at: 1,
      urls: [`wss://r${index}.test/`],
      readOnly: ['wss://read.test/'],
    },
  };
});
afterEach(() => localStorage.clear());

it('restores every admitted public face locked, including the last active account', () => {
  rememberAccounts(accounts);
  const last = accounts.at(-1)!;
  const faces = rememberedAccounts(last.author.pubkey);
  expect(faces.map((a) => a.author.pubkey)).toEqual(accounts.map((a) => a.author.pubkey));
  expect(faces.at(-1)).toMatchObject({ locked: true, unread: 0 });
  expect(faces.at(-1)?.writeRelays).toBeUndefined();
  const raw = localStorage.getItem('lkjstr:account:faces')!;
  expect(JSON.parse(raw)).toHaveLength(accounts.length);
});

it('keeps later accounts’ verified routes through discovery and drops removed accounts', () => {
  const cache = writeRelayCache();
  cache.update(accounts);
  const raw = localStorage.getItem('lkjstr:write-relay-lists')!;
  expect(Object.keys(JSON.parse(raw))).toHaveLength(accounts.length);
  const last = accounts.at(-1)!;
  cache.update(accounts.map((a) => ({ ...a, writeRelays: undefined })));
  expect(writeRelayCache().get(last.author.pubkey)).toEqual(last.writeRelays);
  cache.update(accounts.slice(0, -1));
  expect(cache.get(last.author.pubkey)).toBeUndefined();
});
