import type { Binding } from './napplet-binding.ts';

type Handler = (value: unknown) => void;
type Options = { payload?: unknown; handler?: string; handlerHint?: unknown; behavior?: unknown };

export function createIntentBinding(wire: Binding) {
  const waiting: unknown[] = []; // A shell can queue at most 16 deliveries before the listener starts.
  const handlers = new Set<Handler>();
  wire.on('intent.deliver', ({ delivery }) => {
    if (!handlers.size && waiting.length < 16) waiting.push(delivery);
    for (const handler of handlers) handler(delivery);
  });
  const invoke = async (uri: string, options?: Options, open = false) => {
    const request = normalize(uri, options);
    if (!request || (open && request.action !== 'open')) throw new Error('invalid convention');
    return (await wire.ask('intent.invoke', { request })).result;
  };
  return Object.freeze({
    invoke,
    open: (uri: string, options?: Options) => invoke(uri, options, true),
    available: (archetype: string) =>
      wire.ask('intent.available', { archetype }).then((reply) => reply.availability),
    handlers: () => wire.ask('intent.handlers').then((reply) => reply.handlers),
    onChanged: (handler: Handler) =>
      wire.on('intent.changed', (message) => handler(message.availability)),
    onDelivery(handler: Handler) {
      if (handlers.size < 16) handlers.add(handler);
      for (const delivery of waiting.splice(0)) handler(delivery);
      return Object.freeze({ close: () => handlers.delete(handler) });
    },
  });
}

function normalize(uri: string, options?: Options) {
  if (typeof uri !== 'string' || uri.length > 8192 || uri.includes('#') || options?.handlerHint)
    return;
  const parsed = /^(napplet:([a-z][a-z0-9-]*)\/([a-z][a-z0-9-]*))(?:\?(.*))?$/.exec(uri);
  if (!parsed) return;
  const [, convention, archetype, action, query] = parsed;
  if (query !== undefined && options && Object.hasOwn(options, 'payload')) return;
  let payload = options?.payload;
  if (query !== undefined) {
    const fields = new Map<string, string>();
    try {
      for (const entry of query.split('&')) {
        const delimiter = entry.indexOf('=');
        if (delimiter < 1) return;
        const key = decodeURIComponent(entry.slice(0, delimiter));
        if (fields.has(key)) return;
        fields.set(key, decodeURIComponent(entry.slice(delimiter + 1)));
      }
    } catch {
      return;
    }
    payload = Object.fromEntries(fields);
  }
  return {
    convention,
    archetype,
    action,
    payload,
    handler: options?.handler,
    behavior: options?.behavior,
  };
}
