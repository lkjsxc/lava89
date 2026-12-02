import { nappletStorage } from '../engine/napplet-storage.ts';
import { builtinSharedStorage } from '../engine/napplet-sync.ts';
import type { NappletManifest } from '../engine/protocol.ts';
import type { Envelope } from './napplet-inner.ts';

export function createNappletStorageHost(
  manifest: NappletManifest,
  instance: string,
  signal: AbortSignal,
  migration?: Parameters<typeof nappletStorage>[2],
  account: () => string = () => '',
) {
  const local = nappletStorage(manifest, instance, migration);
  const shared = builtinSharedStorage(manifest, account, local);
  const storage: typeof local = (command, active) =>
    shared && command.scope === 'shared' ? shared(command, active) : local(command, active);
  const operations = new Set(['get', 'set', 'remove', 'keys']);
  let pending = 0;
  return async (
    { type, id, key, value, scope = 'shared' }: Envelope,
    active = signal,
  ): Promise<Envelope | undefined> => {
    const operation = type.slice('storage.'.length);
    if (!operations.has(operation)) return;
    const response = { type: `${type}.result`, id };
    if (scope !== 'shared' && scope !== 'instance') return { ...response, error: 'invalid scope' };
    if (operation !== 'keys' && (typeof key !== 'string' || key.length > 16 * 1024))
      return { ...response, error: 'invalid key' };
    if (operation === 'set' && (typeof value !== 'string' || value.length > 16 * 1024))
      return { ...response, error: 'invalid value' };
    if (pending >= 16) return { ...response, error: 'too many requests' };
    pending++;
    try {
      if (operation === 'keys')
        return { ...response, ...(await storage({ operation, scope }, active)) };
      if (operation === 'set')
        return {
          ...response,
          ...(await storage(
            { operation, scope, key: key as string, value: value as string },
            active,
          )),
        };
      if (operation === 'get' || operation === 'remove')
        return {
          ...response,
          ...(await storage({ operation, scope, key: key as string }, active)),
        };
    } finally {
      pending--;
    }
  };
}
