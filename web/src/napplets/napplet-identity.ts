import type { Engine } from '../engine/client.ts';
import { ability } from '../views/can.ts';
import type { Envelope } from './napplet-inner.ts';
import { finiteNappletRead } from './napplet-reads.ts';

export function createNappletIdentity(
  engine: Engine,
  lifetime: AbortSignal,
  changed: (pubkey: string) => void,
) {
  const publicKey = (): string => (ability(engine) === 'ok' ? engine.me() : '');
  let published = publicKey();
  const off = engine.accounts.subscribe(() => {
    const next = publicKey();
    if (next === published) return;
    published = next;
    changed(next);
  });
  lifetime.addEventListener('abort', off, { once: true });
  let following = false;
  return async ({ type, id }: Envelope, active = lifetime): Promise<Envelope | undefined> => {
    const response = { type: `${type}.result`, id };
    const pubkey = engine.me();
    const account = engine.accounts.get().accounts.find(({ author }) => author.pubkey === pubkey);
    switch (type) {
      case 'identity.getPublicKey':
        return { ...response, pubkey: publicKey() };
      case 'identity.getRelays': {
        const relays = account?.writeRelays;
        if (!relays) return { ...response, error: 'unavailable' };
        return {
          ...response,
          relays: Object.fromEntries([
            ...relays.urls.map((url) => [url, { read: false, write: true }]),
            ...(relays.readOnly ?? []).map((url) => [url, { read: true, write: false }]),
          ]),
        };
      }
      case 'identity.getProfile': {
        const author = account?.author;
        return {
          ...response,
          profile: author?.profileId
            ? {
                pubkey: author.pubkey,
                displayName: author.name,
                picture: author.picture,
                nip05: author.nip05,
              }
            : null,
        };
      }
      case 'identity.getFollows': {
        if (!pubkey) return { ...response, pubkeys: [] };
        if (following) return { ...response, error: 'busy' };
        following = true;
        const pubkeys = await finiteNappletRead(
          engine,
          { source: 'following', pubkey, account: pubkey },
          100,
          active,
          (rows, end) =>
            end
              ? rows.flatMap((row) => (row.kind === 'person' ? [row.author.pubkey] : []))
              : undefined,
        );
        following = false;
        if (engine.me() !== pubkey) return { ...response, error: 'account changed' };
        return { ...response, pubkeys };
      }
      case 'identity.getList':
      case 'identity.getZaps':
      case 'identity.getMutes':
      case 'identity.getBlocked':
      case 'identity.getBadges':
        return { ...response, error: 'unavailable' };
    }
  };
}
