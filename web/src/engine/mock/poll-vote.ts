import type { World } from './world.ts';

/** The reader's vote replaces their last one. Returns the engine's own code when it would not count. */
export function mockVote(
  world: World,
  id: string,
  chosen: readonly string[],
): 'poll-ended' | 'rejected' | undefined {
  const note = world.byId.get(id);
  const poll = note?.poll;
  if (!note || !poll || !chosen.length || (!poll.multiple && chosen.length > 1)) return 'rejected';
  if (!chosen.every((one) => poll.options.some((o) => o.id === one))) return 'rejected';
  if (poll.endsAt !== undefined && poll.endsAt < Date.now()) return 'poll-ended';
  note.poll = {
    ...poll,
    voters: poll.voters + (poll.options.some((o) => o.mine) ? 0 : 1),
    options: poll.options.map((o) => {
      const mine = chosen.includes(o.id);
      return { ...o, mine, votes: o.votes + Number(mine) - Number(o.mine) };
    }),
  };
  return undefined;
}
