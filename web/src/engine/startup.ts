// Only engine plumbing changes between mock and release builds.
import { kv } from '../shared/storage.ts';
import { workerTransport as mockTransport, type Transport } from './client.ts';
import type { FromEngine, RelayEntry, ToEngine } from './protocol.ts';
import { publicSnapshots } from './public-snapshots.ts';
import { coalesceReadingHints } from './reading-hints.ts';
import { writeRelayCache } from './write-relay-cache.ts';

export type BootstrapRelay = RelayEntry & { readonly search: boolean };
/** The relays of a reader with no list of their own (owner, 2026-11-17 and 2026-11-29: more of them). Eight general
 * relays are read; a new account writes to the four most used. Three of the eight carry Japanese every hour. Two answer
 * search only. Measured and listed in docs/read-plan.md, Q7. A saved list holds up to `MAX_SAVED`. */
export const DEFAULT_RELAYS: readonly BootstrapRelay[] = [
  { url: 'wss://relay.damus.io/', read: true, write: true, search: false },
  { url: 'wss://nos.lol/', read: true, write: true, search: false },
  { url: 'wss://yabu.me/', read: true, write: true, search: false },
  { url: 'wss://relay.primal.net/', read: true, write: true, search: false },
  { url: 'wss://relay.nostr.wirednet.jp/', read: true, write: false, search: false },
  { url: 'wss://r.kojira.io/', read: true, write: false, search: false },
  { url: 'wss://nostr.mom/', read: true, write: false, search: false },
  { url: 'wss://offchain.pub/', read: true, write: false, search: false },
  { url: 'wss://search.nos.today/', read: false, write: false, search: true },
  { url: 'wss://relay.nostr.band/', read: false, write: false, search: true },
];
/** A list kept on this device: the defaults and room to grow. */
const MAX_SAVED = 16;

export function bootstrapRelays(account = kv.get('account') ?? ''): readonly BootstrapRelay[] {
  return configuredRelays(account) ?? DEFAULT_RELAYS;
}

function configuredRelays(account: unknown): readonly BootstrapRelay[] | undefined {
  const saved = kv.get(`relays:${account}`);
  if (
    !Array.isArray(saved) ||
    saved.length > MAX_SAVED ||
    !saved.every(
      (r) =>
        r &&
        typeof r.url === 'string' &&
        /^wss?:\/\//.test(r.url) &&
        typeof r.read === 'boolean' &&
        typeof r.write === 'boolean' &&
        typeof r.search === 'boolean',
    )
  )
    return undefined;
  return saved;
}

/** NIP-65 edits carry read/write only; keep the frontend's independent search choice. */
export function savedRelays(
  account: string,
  entries: readonly RelayEntry[],
): readonly BootstrapRelay[] {
  const previous = bootstrapRelays(account);
  const next = entries.map((r) => ({
    ...r,
    search: previous.some((p) => p.url === r.url && p.search),
  }));
  for (const r of previous) {
    if (r.search && !next.some((p) => p.url === r.url) && next.length < MAX_SAVED)
      next.push({ ...r, read: false, write: false });
  }
  return next;
}

export async function createTransport(url: string): Promise<Transport> {
  if (!__REAL_ENGINE__) return mockTransport(url);
  type RelayBootstrap = Extract<ToEngine, { t: 'relays' }>;
  const module: { workerTransport(options: { relayBootstrap: RelayBootstrap }): Transport } =
    await import(new URL(url, location.href).href);
  const observedAccount = kv.get('account');
  let account = typeof observedAccount === 'string' ? observedAccount : '';
  const cached = writeRelayCache();
  const bootstrap = (owner: string): RelayBootstrap => {
    const configured = configuredRelays(owner);
    return {
      t: 'relays',
      account: owner || undefined,
      relays: configured ?? DEFAULT_RELAYS,
      usesDefaults: !configured,
      cached: cached.get(owner),
      defaults: DEFAULT_RELAYS.filter((relay) => relay.write).map((relay) => relay.url),
    };
  };
  const transport = coalesceReadingHints(
    module.workerTransport({ relayBootstrap: bootstrap(account) }),
  );
  // Bound by the transport's 64 in-flight actions. Persist only confirmed relay edits.
  const saves = new Map<string, { as: string; relays: readonly RelayEntry[] }>();
  let heard: ((msg: FromEngine) => void) | undefined;
  return publicSnapshots({
    post(msg, transfer) {
      if (msg.t === 'act' && msg.action.a === 'relays.save') {
        const { req, action } = msg;
        if (!action.as) {
          // A visitor's list belongs to this device alone: nothing is signed or published. It is kept here and
          // handed to the engine as the relays to read from.
          kv.set('relays:', savedRelays('', action.relays));
          transport.post(bootstrap(''));
          queueMicrotask(() => heard?.({ t: 'result', req, ok: true }));
          return;
        }
        saves.set(req, action);
      }
      transport.post(msg, transfer);
    },
    listen(fn) {
      heard = fn;
      transport.listen((msg) => {
        // The next Worker is told the list saved on this device now: another tab may have changed it.
        if (msg.t === 'reconnect') transport.post(bootstrap(account));
        if (msg.t === 'result') {
          const save = saves.get(msg.req);
          saves.delete(msg.req);
          if (save && msg.ok) kv.set(`relays:${save.as}`, savedRelays(save.as, save.relays));
        }
        if (msg.t === 'accounts') {
          cached.update(msg.accounts);
          if (account !== (msg.active ?? '')) {
            account = msg.active ?? '';
            transport.post(bootstrap(account));
          }
        }
        fn(msg);
      });
    },
    close() {
      saves.clear();
      transport.close();
    },
  });
}
