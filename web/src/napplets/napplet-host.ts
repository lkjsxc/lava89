import type { NappletManifest } from '../engine/protocol.ts';
import { knownPerson } from '../shared/people.ts';
import { plainName } from '../views/parts.ts';
import type { ViewEnv } from '../views/registry.ts';
import { createNappletIdentity } from './napplet-identity.ts';
import type { Envelope } from './napplet-inner.ts';
import { createNappletIntent } from './napplet-intent.ts';
import { createNappletRelay } from './napplet-relay.ts';
import { createNappletStorageHost } from './napplet-storage-host.ts';
import { createNappletTheme } from './napplet-theme.ts';

export const NAP_DOMAINS = ['shell', 'theme', 'identity', 'relay', 'storage', 'intent'] as const;
type Send = (message: Envelope) => void;

export function createNappletHost(
  env: ViewEnv,
  owner: HTMLElement,
  manifest: NappletManifest,
  title: string,
  migration?: Parameters<typeof createNappletStorageHost>[3],
) {
  const lifetime = new AbortController();
  const { signal } = lifetime;
  let post: Send | undefined;
  const author = knownPerson(manifest.author);
  const relay = createNappletRelay(
    env,
    title,
    author ? plainName(author) : manifest.author,
    signal,
  );
  const identity = createNappletIdentity(env.engine, signal, (pubkey) =>
    post?.({ type: 'identity.changed', pubkey }),
  );
  const intent = createNappletIntent(env, signal);
  const storage = createNappletStorageHost(manifest, env.instance, signal, migration);
  const theme = createNappletTheme(owner, signal);
  let account = env.engine.me();
  const off = env.engine.accounts.subscribe(() => {
    const next = env.engine.me();
    if (next === account) return;
    account = next;
    relay.release('account changed');
  });
  signal.addEventListener('abort', off, { once: true });

  const receive = async (message: Envelope, reply: Send): Promise<void> => {
    const { type, id } = message;
    if (
      signal.aborted ||
      !env.visible.get() ||
      typeof id !== 'string' ||
      id.length === 0 ||
      id.length > 64
    )
      return;
    const respond = (response?: Envelope): void => {
      if (response && !signal.aborted) reply(response);
    };
    switch (type.split('.', 1)[0]) {
      case 'theme':
        if (type === 'theme.get') respond({ type: 'theme.get.result', id, theme: theme.get() });
        break;
      case 'identity':
        respond(await identity(message));
        break;
      case 'storage':
        respond(await storage(message));
        break;
      case 'relay':
        await relay.receive(message, respond);
        break;
      case 'intent':
        await intent(message, respond);
        break;
    }
  };
  return {
    domains: NAP_DOMAINS,
    connect(send: Send): void {
      post = send;
      theme.bind(send);
    },
    receive(message: Envelope, reply: Send): void {
      void receive(message, reply).catch(() => {});
    },
    close(): void {
      lifetime.abort();
      post = undefined;
    },
  };
}
