// The reader's vote on a poll before it counts: what they picked, and what is being sent. A vote is public and cannot
// be taken back, only changed, so a pick is sent by its own button and never by the press that made it.
import type { Poll } from '../engine/protocol.ts';
import { able, failureText } from './can.ts';
import { toast } from './parts.ts';
import type { ViewEnv } from './registry.ts';

type Vote = { readonly picked: ReadonlySet<string>; readonly sending: boolean };
const LIMIT = 100; // Picks not sent, the oldest forgotten first. One being sent leaves when it settles.
const votes = new Map<string, Vote>();
const slot = (as: string, id: string): string => `${as}\n${id}`;
const reader = (env: ViewEnv): string => env.engine.accounts.get().active ?? '';

const own = (poll: Poll): string[] => poll.options.filter((o) => o.mine).map((o) => o.id);
const same = (a: ReadonlySet<string>, b: readonly string[]): boolean =>
  a.size === b.length && b.every((id) => a.has(id));

function set(key: string, vote: Vote | undefined): void {
  votes.delete(key);
  if (vote) votes.set(key, vote);
  if (votes.size <= LIMIT) return;
  const oldest = [...votes].find(([, held]) => !held.sending);
  if (oldest) votes.delete(oldest[0]);
}

/** What to mark on the poll: the pick, or the vote that counts now. `unsent`: it differs from that vote. */
export function voteOf(
  env: ViewEnv,
  id: string,
  poll: Poll,
): { picked: ReadonlySet<string>; unsent: boolean; sending: boolean } {
  const held = votes.get(slot(reader(env), id));
  const mine = own(poll);
  return held
    ? { ...held, unsent: held.picked.size > 0 && !same(held.picked, mine) }
    : { picked: new Set(mine), unsent: false, sending: false };
}

export function pick(env: ViewEnv, id: string, poll: Poll, option: string): void {
  if (!able(env)) return;
  const { picked, sending } = voteOf(env, id, poll);
  if (sending) return;
  const next = new Set(poll.multiple ? picked : []);
  if (picked.has(option)) next.delete(option);
  else next.add(option);
  // Nothing picked is the vote that stands: there is no empty vote to send.
  const idle = !next.size || same(next, own(poll));
  set(slot(reader(env), id), idle ? undefined : { picked: next, sending: false });
}

/** Sends the pick. It stays marked while a relay answers, and to try again when none took it. */
export async function sendVote(
  env: ViewEnv,
  id: string,
  poll: Poll,
  redraw: () => void,
): Promise<void> {
  if (!able(env)) return;
  const { picked, unsent, sending } = voteOf(env, id, poll);
  if (sending || !unsent) return;
  const as = reader(env);
  const key = slot(as, id);
  const options = poll.options.map((o) => o.id).filter((option) => picked.has(option));
  set(key, { picked, sending: true });
  redraw();
  const result = await env.engine
    .act({ a: 'publish', as, what: { k: 'vote', id, options } })
    .catch(() => undefined);
  set(key, result?.ok ? undefined : { picked, sending: false });
  redraw();
  if (!result?.ok) toast(env.layer, failureText(result?.error, 'fail.what.vote'));
}
