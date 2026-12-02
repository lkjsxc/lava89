import { expect, it, vi } from 'vitest';
import type { AccountState, Engine } from '../src/engine/client-api.ts';
import {
  deleteMedia,
  inspectMediaDelete,
  mediaDeleteCapability,
} from '../src/engine/client-media-delete.ts';
import { createCore } from '../src/engine/mock/core.ts';
import { createMockMediaDelete, MEDIA_DELETE_FIXTURES } from '../src/engine/mock/media-delete.ts';
import { SELF } from '../src/engine/mock/people.ts';
import { idOf } from '../src/engine/mock/world.ts';
import type { Account, FromEngine, Media } from '../src/engine/protocol.ts';
import { createSignal } from '../src/shared/signal.ts';

const hash = 'a'.repeat(64);
const image = (url: string, sha256?: string | null): Media => ({ type: 'image', url, sha256 });
it('recognizes canonical and known/configured NIP-96 URLs, rejecting unrelated paths and bad hashes', () => {
  expect(inspectMediaDelete(image(`https://custom.test/p/${hash}.png`))).toMatchObject({
    eligible: true,
    sha256: hash,
    host: 'custom.test',
    protocol: 'blossom',
  });
  expect(inspectMediaDelete(image(`https://custom.test/p/${hash}.png`, null)).eligible).toBe(false);
  expect(
    inspectMediaDelete(image(`https://custom.test/p/${hash}.png`, 'b'.repeat(64))).eligible,
  ).toBe(false);
  expect(inspectMediaDelete(image('https://nostr.build/opaque.png', hash)).protocol).toBe('nip96');
  expect(inspectMediaDelete(image('https://example.test/opaque.png', hash)).reason).toBe(
    'unsupported-host',
  );
  expect(
    inspectMediaDelete(image('https://example.test/other/opaque.png', hash), [
      'https://example.test/path',
    ]).eligible,
  ).toBe(false);
  expect(
    inspectMediaDelete(image('https://example.test/path/opaque.png', hash), [
      'https://example.test/path',
    ]).protocol,
  ).toBe('nip96');
  expect(
    inspectMediaDelete(image('https://example.test/path/opaque.png', hash), [
      { url: 'https://example.test/path', protocol: 'blossom' },
    ]).eligible,
  ).toBe(false);
  expect(inspectMediaDelete(image(`http://example.test/${hash}`)).reason).toBe('invalid-url');
  expect(inspectMediaDelete(image(`https://user@example.test/${hash}`)).reason).toBe('invalid-url');
});
it('reports account readiness and never invokes an action without signing capability or hash', async () => {
  const account: Account = { author: SELF.author, signer: 'local', unread: 0 };
  const accounts = createSignal<{ accounts: readonly Account[]; active?: string }>({
    accounts: [account],
  });
  const accountState = createSignal<AccountState>({ phase: 'loading' });
  const act = vi.fn();
  const engine = {
    accounts,
    accountState,
    me: () => account.author.pubkey,
    act,
  } as unknown as Engine;
  expect(mediaDeleteCapability(engine)).toBe('loading');
  accountState.set({ phase: 'failed', error: { code: 'internal' } });
  expect(mediaDeleteCapability(engine)).toBe('failed');
  accountState.set({ phase: 'ready' });
  accounts.set({ accounts: [] });
  expect(mediaDeleteCapability(engine)).toBe('signed-out');
  accounts.set({ accounts: [{ ...account, signer: 'none' }] });
  expect(mediaDeleteCapability(engine)).toBe('read-only');
  accounts.set({ accounts: [{ ...account, locked: true }] });
  expect(mediaDeleteCapability(engine)).toBe('locked');
  expect((await deleteMedia(engine, MEDIA_DELETE_FIXTURES[0]!)).status).toBe('locked');
  accounts.set({ accounts: [account] });
  expect(mediaDeleteCapability(engine)).toBe('writable');
  expect((await deleteMedia(engine, MEDIA_DELETE_FIXTURES[2]!)).status).toBe('unsupported');
  expect(act).not.toHaveBeenCalled();
});
it('returns deterministic mock host results without mutating the signed note', async () => {
  const out: FromEngine[] = [];
  const core = createCore(
    (m) => out.push(m),
    () => 1000000,
  );
  const action = createMockMediaDelete(core);
  const note = core.world.byId.get(idOf(8999));
  expect(note?.by.author.pubkey).toBe(core.me());
  expect(note?.media).toEqual(MEDIA_DELETE_FIXTURES);
  let req = 0;
  const act = vi.fn(async (a) => {
    action(String(++req), a);
    return out.at(-1);
  });
  const engine = {
    me: core.me,
    accounts: createSignal({ accounts: [{ author: SELF.author, signer: 'local', unread: 0 }] }),
    act,
  } as unknown as Engine;
  const statuses = [];
  for (const media of [...MEDIA_DELETE_FIXTURES, MEDIA_DELETE_FIXTURES[0]!]) {
    statuses.push((await deleteMedia(engine, media)).status);
  }
  expect(statuses).toEqual([
    'deleted',
    'deleted',
    'unsupported',
    'not-found',
    'unauthorized',
    'not-found',
  ]);
  expect(note?.media).toEqual(MEDIA_DELETE_FIXTURES);
  expect(act).toHaveBeenCalledTimes(5);
});
