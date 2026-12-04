import type { ViewEnv } from '../views/registry.ts';
import type { Envelope } from './napplet-inner.ts';
import { object } from './napplet-reads.ts';

const roles = {
  feed: ['custom', 'a', 'address'],
  profile: ['profile', 'p', 'pubkey'],
  note: ['thread', 'n', 'id'],
  hashtag: ['hashtag', undefined, 'tag'],
} as const;
type Role = keyof typeof roles;
const role = (name: unknown): name is Role =>
  typeof name === 'string' && Object.hasOwn(roles, name);
const handler = (key: Role): string => `lava89:${key}`;
const convention = (key: Role): string => `napplet:${key}/open`;
const availability = (archetype: string) => ({
  archetype,
  available: role(archetype),
  hasDefault: role(archetype),
  candidates: role(archetype)
    ? [
        {
          id: handler(archetype),
          actions: ['open'],
          conventions: [convention(archetype)],
          isDefault: true,
          contracts: [{ convention: convention(archetype), params: [roles[archetype][2]] }],
        },
      ]
    : [],
});

export function createNappletIntent(env: ViewEnv, lifetime: AbortSignal) {
  let invoking = false;
  return async (
    message: Envelope,
    send: (reply: Envelope) => void,
    active = lifetime,
  ): Promise<void> => {
    const { type, id } = message;
    const response = { type: `${type}.result`, id };
    if (type === 'intent.handlers')
      return send({ ...response, handlers: Object.keys(roles).map(availability) });
    if (type === 'intent.available') {
      if (typeof message.archetype === 'string' && message.archetype.length <= 64)
        send({ ...response, availability: availability(message.archetype) });
      else send({ ...response, error: 'invalid archetype' });
      return;
    }
    if (type !== 'intent.invoke') return;
    const reject = (error: string): void => send({ ...response, result: { ok: false, error } });
    if (invoking || !env.visible.get()) return reject('invoke rejected');
    const request = object(message.request);
    if (!request) return reject('invalid convention');
    const { archetype, action, payload, handler: requested, handlerHint, behavior } = request;
    if (!role(archetype) || action !== 'open' || request.convention !== convention(archetype))
      return reject('unsupported convention');
    if (
      handlerHint ||
      (requested !== undefined &&
        requested !== 'default' &&
        requested !== handler(archetype) &&
        requested !== `lkjstr:${archetype}`)
    )
      return reject('no handler');
    const [kind, route, field] = roles[archetype];
    const value = typeof payload === 'string' ? payload : object(payload)?.[field];
    if (typeof value !== 'string' || value.length > 5000) return reject('invalid payload');
    const ref = value.replace(/^nostr:/i, '');
    let state:
      | { ref: string }
      | { pubkey: string }
      | { id: string }
      | { tag: string; title: string } = { ref };
    if (!route) {
      if (!/^[^#\s]{1,64}$/u.test(value)) return reject('invalid payload');
      state = { tag: value, title: `#${value}` };
    } else if (route !== 'a' && /^[a-f0-9]{64}$/.test(ref))
      state = route === 'p' ? { pubkey: ref } : { id: ref };
    else {
      invoking = true;
      const result = await env.engine.act({ a: 'link.check', route, ref });
      invoking = false;
      if (lifetime.aborted || active.aborted) return;
      if (!result.ok || (route === 'a' && !result.id?.startsWith('31890:')))
        return reject('invalid payload');
    }
    if (!env.visible.get()) return reject('invoke rejected');
    send({
      ...response,
      result: {
        ok: true,
        archetype,
        action,
        convention: convention(archetype),
        handler: handler(archetype),
      },
    });
    env.open(kind, state, { background: object(behavior)?.focus === false });
  };
}
