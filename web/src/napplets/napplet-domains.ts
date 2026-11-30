import type { Binding } from './napplet-binding.ts';
import { createIntentBinding } from './napplet-intent-binding.ts';

type ValueHandler = (value: unknown) => void;
const fields = [
  ['getPublicKey', 'pubkey'],
  ['getRelays', 'relays'],
  ['getProfile', 'profile'],
  ['getFollows', 'pubkeys'],
  ['getZaps', 'zaps'],
  ['getMutes', 'pubkeys'],
  ['getBlocked', 'pubkeys'],
  ['getBadges', 'badges'],
] as const;

export function basicDomains(wire: Binding) {
  const value = (type: string, field: string, input?: Record<string, unknown>) =>
    wire.ask(type, input).then((reply) => reply[field]);
  const on = (type: string, field: string, handler: ValueHandler) =>
    wire.on(type, (data) => handler(data[field]));
  const storage = (scope: 'shared' | 'instance') => ({
    getItem: (key: string) => value('storage.get', 'value', { key, scope }),
    setItem: (key: string, value: string) =>
      wire.ask('storage.set', { key, value, scope }).then(() => {}),
    removeItem: (key: string) => wire.ask('storage.remove', { key, scope }).then(() => {}),
    keys: () => value('storage.keys', 'keys', { scope }),
  });
  return {
    theme: Object.freeze({
      get: () => value('theme.get', 'theme'),
      onChanged: (handler: ValueHandler) => on('theme.changed', 'theme', handler),
    }),
    storage: Object.freeze({ ...storage('shared'), instance: Object.freeze(storage('instance')) }),
    identity: Object.freeze({
      ...Object.fromEntries(
        fields.map(([name, field]) => [name, () => value(`identity.${name}`, field)]),
      ),
      getList: (listType: string) => value('identity.getList', 'entries', { listType }),
      onChanged: (handler: ValueHandler) => on('identity.changed', 'pubkey', handler),
    }),
    relay: Object.freeze({
      query: (filters: unknown) => value('relay.query', 'events', { filters: array(filters) }),
      queryWindow: (filters: unknown) =>
        wire.ask('relay.query', { filters: array(filters) }).then(({ events, complete }) => ({
          events,
          complete,
        })),
      publish: (event: unknown) => value('relay.publish', 'event', { event }),
      publishEncrypted: (event: unknown, recipient: string, encryption?: string) =>
        value('relay.publishEncrypted', 'event', { event, recipient, encryption }),
      subscribe: (filters: unknown, options?: { relay?: string }) =>
        subscribe(wire, array(filters), options?.relay),
    }),
    intent: createIntentBinding(wire),
  };
}

const array = (filters: unknown): readonly unknown[] =>
  Array.isArray(filters) ? filters : [filters];

function subscribe(wire: Binding, filters: readonly unknown[], relay?: string) {
  const subId = wire.id();
  let closed = false;
  const listen = (type: string, field: string, handler: ValueHandler) =>
    wire.on(type, (message) => {
      if (!closed && message.subId === subId) handler(message[field]);
    });
  const watches: { close(): void }[] = [];
  const release = (): void => {
    closed = true;
    for (const watch of watches.splice(0)) watch.close();
  };
  const observe = (type: string, field: string, handler: ValueHandler) => {
    const watch = listen(type, field, handler);
    if (watches.length < 12) watches.push(watch);
    else watch.close();
    return watch;
  };
  watches.push(listen('relay.closed', 'reason', () => queueMicrotask(release)));
  wire.send({ type: 'relay.subscribe', id: wire.id(), subId, filters, relay });
  return Object.freeze({
    onEvent: (handler: ValueHandler) => observe('relay.event', 'result', handler),
    onEose: (handler: ValueHandler) => observe('relay.eose', 'subId', handler),
    onClosed: (handler: ValueHandler) => observe('relay.closed', 'reason', handler),
    close(): void {
      if (closed) return;
      release();
      wire.send({ type: 'relay.close', id: wire.id(), subId });
    },
  });
}
