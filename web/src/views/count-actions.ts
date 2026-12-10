import type { ActResult } from '../engine/client.ts';
import type { Action, Reaction } from '../engine/protocol.ts';
import { reactionLabel } from '../shared/reactions.ts';
import { UNDO_MS } from '../shared/undo.ts';

export type CountAction =
  | { readonly k: 'repost' }
  | {
      readonly k: 'reaction';
      readonly emoji: string;
      readonly url?: string;
      readonly address?: string;
      readonly set?: string;
    };

type Publish = Extract<Action, { a: 'publish' }>['what'];
type OfferUndo = (cancel: () => void) => () => void;
/** The opposite press made while this one was being sent: sent once it is answered, if it was accepted. */
type Next = {
  send: () => Promise<ActResult>;
  done: (r: ActResult) => void;
  offerUndo?: OfferUndo;
};
type Pending = {
  as: string;
  id: string;
  what: CountAction;
  removing: boolean;
  cancel?: () => void;
  next?: Next;
};
/** What the reader last asked for: the opposite once a press against the one in flight is waiting. */
const meant = (entry: Pending): boolean => (entry.next ? !entry.removing : entry.removing);
// Holds the last eight seconds of grace presses and the client's in-flight actions.
const actions = new Map<string, Pending>();
type Watcher = (as: string, id: string) => void;
const watchers = new Set<Watcher>(); // One per mounted list or set of act controls.
const identity = (what: CountAction): string =>
  what.k === 'repost' ? 'repost' : JSON.stringify([reactionLabel(what.emoji), what.url ?? '']);
const keyOf = (as: string, id: string, what: CountAction): string =>
  JSON.stringify([as, id, identity(what)]);
const changed = (as: string, id: string): void => [...watchers].forEach((fn) => void fn(as, id));

export function onCountAction(fn: Watcher): () => void {
  watchers.add(fn);
  return () => void watchers.delete(fn);
}

export const countActionPending = (as: string, id: string, what: CountAction): boolean =>
  actions.size > 0 && actions.has(keyOf(as, id, what));

export function countActionInFlight(as: string, id: string, what: CountAction): boolean {
  const entry = actions.get(keyOf(as, id, what));
  return entry !== undefined && entry.cancel === undefined;
}

export function cancelHeldCountAction(as: string, id: string, what: CountAction): boolean {
  const cancel = actions.get(keyOf(as, id, what))?.cancel;
  cancel?.();
  return cancel !== undefined;
}

export function countActionStamp(as: string, id: string): string {
  let stamp = '';
  for (const entry of actions.values())
    if (entry.as === as && entry.id === id) stamp += `${identity(entry.what)}\n`;
  return stamp;
}

export function countPublication(id: string, what: CountAction, removing = false): Publish {
  if (what.k === 'repost')
    return removing ? { k: 'delete', id, of: 'repost' } : { k: 'repost', id };
  const { emoji, url, address } = what;
  // The picture distinguishes custom reactions that share a shortcode.
  if (removing) return { k: 'delete', id, of: 'reaction', emoji, url: url ?? '' };
  return { k: 'reaction', id, emoji, url, ...(address ? { address } : {}) };
}

function hold(entry: Pending, offerUndo: OfferUndo): Promise<boolean> {
  return new Promise((resolve) => {
    const finish = (send: boolean): void => {
      clearTimeout(timer);
      delete entry.cancel;
      withdraw();
      resolve(send);
    };
    entry.cancel = () => finish(false);
    const withdraw = offerUndo(entry.cancel);
    const timer = setTimeout(() => finish(true), UNDO_MS);
    changed(entry.as, entry.id);
  });
}

export async function sendCountAction(
  as: string,
  id: string,
  what: CountAction,
  send: () => Promise<ActResult>,
  done: (r: ActResult) => void,
  removing = false,
  offerUndo?: OfferUndo,
): Promise<void> {
  const key = keyOf(as, id, what);
  if (removing && cancelHeldCountAction(as, id, what)) return;
  const busy = actions.get(key);
  if (busy) {
    // Taking a reaction back (or making it again) while it is being sent is a press like any other: it waits for the
    // answer instead of being lost, and pressing back before then forgets it. A repeated press changes nothing.
    if (busy.removing !== removing) busy.next ??= { send, done, offerUndo };
    else delete busy.next;
    changed(as, id);
    return;
  }
  const entry: Pending = { as, id, what, removing };
  actions.set(key, entry);
  let result: ActResult | undefined;
  try {
    if (!removing && offerUndo && !(await hold(entry, offerUndo))) return;
    const answer = send();
    changed(as, id);
    result = await answer;
  } catch {
    result = { t: 'result', req: '', ok: false, error: { code: 'internal' } };
  } finally {
    actions.delete(key);
    if (!result) changed(as, id);
  }
  try {
    done(result);
  } finally {
    changed(as, id);
  }
  // A refused publication leaves nothing to take back (or a removal refused leaves the reaction): the press is moot.
  const next = entry.next;
  if (next && result.ok)
    await sendCountAction(as, id, what, next.send, next.done, !removing, next.offerUndo);
}

type Counted = {
  readonly id: string;
  readonly mine: { readonly reposted: boolean };
  readonly counts: { readonly reposts: number; readonly reactions: number };
  readonly reactions: readonly Reaction[];
};

/** While a publication is pending, draw the new state once even if the engine's row update arrives first. */
export function withCountActions<T extends Counted>(row: T, as: string): T {
  let out = row;
  for (const entry of actions.values()) {
    if (entry.as === as && entry.id === row.id && !meant(entry))
      out = applyCountAction(out, entry.what);
  }
  return out;
}

export function applyCountAction<T extends Counted>(row: T, what: CountAction): T {
  if (what.k === 'repost') {
    if (row.mine.reposted) return row;
    return {
      ...row,
      mine: { ...row.mine, reposted: true },
      counts: { ...row.counts, reposts: row.counts.reposts + 1 },
    };
  }
  const label = reactionLabel(what.emoji);
  const same = (r: Reaction): boolean =>
    reactionLabel(r.emoji) === label && (r.url ?? '') === (what.url ?? '');
  if (row.reactions.some((r) => r.mine && same(r))) return row;
  const there = row.reactions.find(same);
  const mine = {
    emoji: there?.emoji ?? what.emoji,
    url: what.url,
    address: what.address ?? there?.address,
    set: what.set ?? there?.set,
    count: (there?.count ?? 0) + 1,
    mine: true,
  };
  return {
    ...row,
    counts: { ...row.counts, reactions: row.counts.reactions + 1 },
    reactions: there
      ? row.reactions.map((r) => (r === there ? { ...r, ...mine } : r))
      : [...row.reactions, mine],
  };
}
