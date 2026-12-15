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
const requestLimit = 32; // The binding admits at most 32 pending asks.

export function createNappletHost(
  env: ViewEnv,
  owner: HTMLElement,
  manifest: NappletManifest,
  title: string,
  migration?: Parameters<typeof createNappletStorageHost>[3],
) {
  const lifetime = new AbortController();
  const { signal } = lifetime;
  let activity = new AbortController();
  let paused = false;
  let post: Send | undefined;
  const pending = new Map<string, string>();
  const cancelled = new Map<string, string>();
  const closedSubs = new Map<string, Envelope>();
  // Storage answers that completed while paused, delivered on resume. Bound: requestLimit (they were pending).
  const held = new Map<string, { response: Envelope; owner: string }>();
  let identityChange: Envelope | undefined;
  let themeChange: Envelope | undefined;

  const emit = (message: Envelope): void => {
    if (signal.aborted) return;
    if (!paused) post?.(message);
    else if (message.type === 'identity.changed') identityChange = message;
    else if (message.type === 'theme.changed') themeChange = message;
    else if (
      message.type === 'relay.closed' &&
      typeof message.subId === 'string' &&
      closedSubs.size < requestLimit
    )
      closedSubs.set(message.subId, message);
  };
  const cancel = (id: string, type: string): void => {
    if (cancelled.size < requestLimit) cancelled.set(id, type);
  };
  const author = knownPerson(manifest.author);
  const relay = createNappletRelay(
    env,
    owner,
    title,
    author ? plainName(author) : manifest.author,
    signal,
  );
  const identity = createNappletIdentity(env.engine, signal, (pubkey) =>
    emit({ type: 'identity.changed', pubkey }),
  );
  const intent = createNappletIntent(env, signal);
  const storage = createNappletStorageHost(manifest, env.instance, signal, migration, () =>
    env.engine.me(),
  );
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
    if (signal.aborted || typeof id !== 'string' || id.length === 0 || id.length > 64) return;
    // Keep logical subscriptions in sync even while their engine reads are suspended.
    if (type === 'relay.subscribe' || type === 'relay.close') {
      await relay.receive(message, emit);
      return;
    }
    if (paused || !env.visible.get() || document.hidden) {
      cancel(id, type);
      return;
    }
    if (pending.size >= requestLimit || pending.has(id)) return;
    pending.set(id, type);
    // An admitted storage operation is local, bounded and scoped to this instance: a temporary pause neither aborts
    // it nor drops its answer, which waits for resume. Teardown still aborts it; other asks stop with the pause.
    const kept = type.startsWith('storage.');
    const active = kept ? signal : activity.signal;
    const owner = env.engine.me();
    const respond = (response?: Envelope): void => {
      if (!response || active.aborted || signal.aborted) return;
      if (!paused) reply(response);
      else if (kept && held.size < requestLimit) held.set(id, { response, owner });
    };
    try {
      switch (type.split('.', 1)[0]) {
        case 'theme':
          if (type === 'theme.get') respond({ type: 'theme.get.result', id, theme: theme.get() });
          break;
        case 'identity':
          respond(await identity(message, active));
          break;
        case 'storage':
          respond(await storage(message, active));
          break;
        case 'relay':
          await relay.receive(message, respond);
          break;
        case 'intent':
          await intent(message, respond, active);
          break;
      }
    } finally {
      if (!active.aborted) pending.delete(id);
    }
  };
  return {
    domains: NAP_DOMAINS,
    connect(send: Send): void {
      post = send;
      theme.bind(emit);
    },
    receive(message: Envelope, reply: Send): void {
      void receive(message, reply).catch(() => {});
    },
    setPaused(value: boolean): void {
      if (paused === value || signal.aborted) return;
      paused = value;
      if (paused) {
        for (const [id, type] of pending) {
          if (type.startsWith('storage.')) continue;
          cancel(id, type);
          pending.delete(id);
        }
        activity.abort();
        relay.setPaused(true);
      } else {
        activity = new AbortController();
        // Interrupted asks reject instead of hanging indefinitely. The napplet
        // may retry them; no private result or event payload is queued while hidden.
        for (const [id, type] of cancelled) emit({ type: `${type}.result`, id, error: 'paused' });
        cancelled.clear();
        // A held answer belongs to the account it was asked under; after a switch the napplet asks again.
        for (const [id, { response, owner }] of held)
          emit(owner === env.engine.me() ? response : { type: response.type, id, error: 'paused' });
        held.clear();
        for (const message of closedSubs.values()) emit(message);
        closedSubs.clear();
        if (identityChange) emit(identityChange);
        if (themeChange) emit(themeChange);
        identityChange = themeChange = undefined;
        relay.setPaused(false);
      }
    },
    close(): void {
      activity.abort();
      lifetime.abort();
      post = undefined;
      pending.clear();
      cancelled.clear();
      held.clear();
      closedSubs.clear();
      identityChange = themeChange = undefined;
    },
  };
}
