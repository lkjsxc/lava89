import type { Envelope } from './napplet-inner.ts';

type Handler = (message: Envelope) => void;
type Fields = Record<string, unknown>;
type Pending = { type: string; finish: Handler };

export function createNappletBinding(port: MessagePort) {
  const post = port.postMessage.bind(port);
  const parse = JSON.parse;
  const stringify = JSON.stringify;
  const pending = new Map<string, Pending>(); // Four relay queries and up to 28 other replies.
  const listeners = new Map<string, Set<Handler>>(); // Known push types only, 16 listeners per type.
  let serial = 0;
  const send = (message: Envelope): void => {
    const json = stringify(message);
    if (json.length > 112 * 1024) throw new Error('request too large');
    // A napplet can customize JSON serialization, but the binding owns the message type.
    post({ ...parse(json), type: message.type });
  };
  port.addEventListener('message', ({ data }: MessageEvent<Envelope>) => {
    const reply = typeof data.id === 'string' ? pending.get(data.id) : undefined;
    if (reply?.type === data.type) {
      pending.delete(data.id as string);
      reply.finish(data);
      return;
    }
    for (const handler of listeners.get(data.type) ?? []) {
      try {
        handler(data);
      } catch {
        /* An applet handler owns its own failure. */
      }
    }
  });
  port.start();
  return {
    id: () => String(++serial),
    send,
    ask(type: string, fields: Fields = {}): Promise<Envelope> {
      return new Promise((resolve, reject) => {
        if (pending.size >= 32) return reject(new Error('too many requests'));
        const id = String(++serial);
        try {
          send({ ...fields, type, id });
        } catch (error) {
          return reject(error);
        }
        pending.set(id, {
          type: `${type}.result`,
          finish: (data) => {
            if (typeof data.error === 'string') reject(new Error(data.error));
            else resolve(data);
          },
        });
      });
    },
    on(type: string, handler: Handler) {
      const group = listeners.get(type) ?? new Set<Handler>();
      if (group.size < 16) {
        listeners.set(type, group);
        group.add(handler);
      }
      return Object.freeze({ close: () => group.delete(handler) });
    },
  };
}

export type Binding = ReturnType<typeof createNappletBinding>;
