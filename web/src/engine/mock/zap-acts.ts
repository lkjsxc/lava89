// A zap as an act in the mock world, as the Worker shapes it (crates/lava89-core/src/engine/wire/zap_act.rs): its own
// exact id, the zapper as actor, the amount and their words; and that zap as the focus of a thread.
import type { ActRef, Author, EventContextLink, NoteRow, NotificationRow } from '../protocol.ts';
import { mockAct } from './act-targets.ts';
import { byPubkey } from './people.ts';
import { type Entry, entry } from './query.ts';
import type { World } from './world.ts';

type Zap = {
  readonly target: string;
  readonly actor: Author;
  readonly msat: string;
  readonly at: number;
  readonly comment?: string | undefined;
};
const zaps = new WeakMap<World, Map<string, Zap>>(); // bound: the fixture rows below, one entry each

const recipientOf = (z: Zap): Pick<ActRef, 'recipient'> => {
  const person = byPubkey(z.target);
  return person ? { recipient: person.author } : {};
};

const actOf = (w: World, z: Zap, me: string): ActRef => ({
  ...mockAct(w, z.target, z.actor, 9735, me, undefined, z.at),
  amountMsat: z.msat,
  ...(z.comment ? { comment: z.comment } : {}),
  ...recipientOf(z),
});

export function mockZap(w: World, zap: Zap, me: string): ActRef {
  const act = actOf(w, zap, me);
  const known = zaps.get(w) ?? new Map<string, Zap>();
  zaps.set(w, known.set(act.id, zap));
  return act;
}

/** The act of a zap notification; nothing for the other kinds. */
export function zapActs(
  w: World,
  row: Omit<NotificationRow, 'kind' | 'key'>,
  me: string,
): ActRef[] | undefined {
  const actor = row.actors[0];
  if (row.type !== 'zap' || !actor || row.zapReceipt?.verification === 'unverified') return;
  const target = row.sourceId ?? row.target?.id ?? me;
  const msat = String((row.sats ?? 0) * 1000);
  return [mockZap(w, { target, actor, msat, at: row.at, comment: row.comment }, me)];
}

/** The one link a listed zap carries to what it was for; none for a zap of a person. */
export function zapLink(w: World, id: string, me: string): EventContextLink | undefined {
  if (byPubkey(id)) return;
  const target = w.byId.get(id);
  return target
    ? {
        id,
        relation: 'zap',
        state: 'ok',
        note: entry(w, target, { me, embedded: true }).row() as NoteRow,
      }
    : { id, relation: 'zap', state: 'missing' };
}

export function zapThread(w: World, id: string | undefined, me: string): Entry[] {
  const zap = zaps.get(w)?.get(id ?? '');
  if (!zap || !id) return [];
  const link = zapLink(w, zap.target, me);
  const row = (): NoteRow => ({
    kind: 'note',
    key: id,
    id,
    bech32: `note1${id.slice(0, 58)}`,
    eventKind: 9735,
    author: zap.actor,
    at: zap.at,
    segments: [],
    media: [],
    quotes: [],
    counts: { replies: 0, reposts: 0, reactions: 0, zaps: 0, partial: false },
    reactions: [],
    mine: { reposted: false, bookmarked: false, own: false },
    selfAct: actOf(w, zap, me),
    ...(link ? { eventContext: [link] } : {}),
    thread: { role: 'focus', depth: 0 },
  });
  const replies = w
    .repliesTo(id)
    .map((n) => entry(w, n, { me, thread: { role: 'reply', depth: 1, parent: id } }));
  return [{ key: id, row }, ...replies];
}
