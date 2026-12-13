// Check diagnostics in the mock: answers chosen by fixture names, so every state of the Check tab can be drawn.
// Names on the mock people resolve; these domains fail one way each: blocked.example (browser refusal),
// slow.example (timeout), gone.example (HTTP 404), broken.example (invalid document). tips@wallet.example pays
// without zaps. The real rules live in crates/lava89-core/src/engine/check.
import { noteRef } from '../../shared/note-id.ts';
import type {
  CheckError,
  CheckQuery,
  CheckState,
  EventEvidence,
  FromEngine,
  ToEngine,
} from '../protocol.ts';
import type { Core } from './engine.ts';
import { PEOPLE } from './people.ts';

type Outcome = CheckState['outcome'];
const FAIL: Record<string, CheckError> = {
  'blocked.example': { k: 'fetch-blocked-or-network' },
  'slow.example': { k: 'timeout' },
  'gone.example': { k: 'http-status', status: 404 },
  'broken.example': { k: 'invalid-document' },
};
const RELAYS = ['wss://relay.example.jp', 'wss://nos.example.net', 'wss://search.example.com'];
const failure = (reason: CheckError) => ({ k: 'failure', reason }) as const;

function name(core: Core, value: string, fresh: boolean, at: number): Outcome {
  const domain = value.slice(value.lastIndexOf('@') + 1);
  const person = PEOPLE.find((p) => p.author.nip05 === value);
  const fail = FAIL[domain];
  const binding = {
    mapping: null,
    claim: 'unavailable' as const,
    status: { k: 'unavailable' as const },
    observedAtMs: null,
  };
  if (!/^[a-z0-9._-]+@[a-z0-9.-]+\.[a-z]+$/.test(value))
    return { k: 'rejected', reason: { k: 'invalid' } };
  if (fresh && fail) return { k: 'nip05', binding: { ...binding, status: failure(fail) } };
  if (!person)
    return {
      k: 'nip05',
      binding: fresh ? { ...binding, status: { k: 'fresh' }, observedAtMs: at } : binding,
    };
  const claim = person.author.verified ? 'matches-current-profile' : 'mismatch';
  return {
    k: 'nip05',
    binding: {
      mapping: person.author.pubkey,
      claim: core.world.notes.length ? claim : 'unavailable',
      status: { k: fresh ? 'fresh' : 'cached-unaged' },
      observedAtMs: fresh ? at : null,
    },
  };
}

function lightning(value: string, fresh: boolean, at: number): Outcome {
  const domain = value.slice(value.lastIndexOf('@') + 1);
  const empty = {
    pay: 'unknown',
    zap: 'unknown',
    minMsat: null,
    maxMsat: null,
    nostrPubkey: null,
  } as const;
  if (!/^[a-z0-9._-]+@[a-z0-9.-]+\.[a-z]+$/.test(value))
    return { k: 'rejected', reason: { k: 'invalid' } };
  if (!fresh)
    return { k: 'lightning', pay: { ...empty, status: { k: 'unavailable' }, observedAtMs: null } };
  const fail =
    FAIL[domain] ?? (domain === 'wallet.example' ? undefined : { k: 'http-status', status: 404 });
  if (fail) return { k: 'lightning', pay: { ...empty, status: failure(fail), observedAtMs: null } };
  const zaps = value !== 'tips@wallet.example';
  const signer = PEOPLE[0]?.author.pubkey ?? null;
  return {
    k: 'lightning',
    pay: {
      status: { k: 'fresh' },
      pay: 'yes',
      zap: zaps ? 'yes' : 'no',
      minMsat: 1_000,
      maxMsat: 100_000_000,
      nostrPubkey: zaps ? signer : null,
      observedAtMs: at,
    },
  };
}

function reference(core: Core, target: CheckQuery['target']): Outcome {
  const missing: EventEvidence = {
    availability: 'not-retained',
    event: null,
    observations: [],
    coverage: 'retained-positive-only',
  };
  const value = target.k === 'reference' ? target.value.replace(/^nostr:/i, '') : '';
  const pubkey =
    target.k === 'pubkey'
      ? target.pubkey
      : PEOPLE.find((p) => p.author.npub === value)?.author.pubkey;
  const note =
    target.k === 'eventId'
      ? core.world.byId.get(target.id)
      : core.world.notes.find((n) => noteRef(n.id) === value);
  if (note) {
    const event = {
      id: note.id,
      pubkey: note.by.author.pubkey,
      kind: note.eventKind ?? 1,
      createdAt: Math.floor(note.at / 1000),
    };
    const observations = RELAYS.slice(0, 1 + (note.text.length % 3)).map((relay) => ({ relay }));
    return {
      k: 'reference',
      reference: { k: 'event', id: note.id },
      evidence: { ...missing, availability: 'held', event, observations },
    };
  }
  if (target.k === 'eventId')
    return { k: 'reference', reference: { k: 'event', id: target.id }, evidence: missing };
  if (pubkey) {
    const person = PEOPLE.find((p) => p.author.pubkey === pubkey);
    if (!person) return { k: 'reference', reference: { k: 'key', pubkey }, evidence: missing };
    const event = {
      id: pubkey,
      pubkey,
      kind: 0,
      createdAt: Math.floor(core.now() / 1000) - 86_400 * 9,
    };
    return {
      k: 'reference',
      reference: { k: 'key', pubkey },
      evidence: {
        ...missing,
        availability: 'held',
        event,
        observations: RELAYS.slice(0, 2).map((relay) => ({ relay })),
      },
    };
  }
  return { k: 'rejected', reason: { k: 'invalid' } };
}

export function createCheckMock(core: Core, post: (msg: FromEngine) => void) {
  const live = new Set<string>(); // bound: one per port, as the Worker's
  return (msg: ToEngine): boolean => {
    if (msg.t === 'check.close') return (live.delete(msg.req), true);
    if (msg.t !== 'check.start') return false;
    const { req, query } = msg;
    live.clear();
    const at = core.now();
    const send = (sequence: number, outcome: Outcome): void =>
      post({
        t: 'check.state',
        req,
        state: { sequence, terminal: outcome.k !== 'pending', observedAtMs: core.now(), outcome },
      });
    if (!core.me()) return (send(1, { k: 'rejected', reason: { k: 'account-unavailable' } }), true);
    const target = query.target;
    const fresh = query.mode === 'resolve-https';
    const answer = (): Outcome =>
      target.k === 'nip05'
        ? name(core, target.name, fresh, core.now())
        : target.k === 'lightningAddress'
          ? lightning(target.address, fresh, core.now())
          : reference(core, target);
    const remote = fresh && (target.k === 'nip05' || target.k === 'lightningAddress');
    if (!remote) return (send(1, answer()), true);
    live.add(req);
    send(1, { k: 'pending' });
    const domain = (target.k === 'nip05' ? target.name : target.address).split('@').pop() ?? '';
    core.later(domain === 'slow.example' ? 2400 : 700 + (at % 300), () => {
      if (live.delete(req)) send(2, answer());
    });
    return true;
  };
}
