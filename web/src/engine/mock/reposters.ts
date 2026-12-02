import type { ActivityQuery, ReposterRow } from '../protocol.ts';
import { mockAct } from './act-targets.ts';
import type { Core } from './engine.ts';
import type { Person } from './people.ts';
import type { MNote } from './world.ts';

export function reposters(
  core: Core,
  note: MNote | undefined,
  query: ActivityQuery,
): ReposterRow[] {
  if (!note) return [];
  const { world } = core;
  const events = [...note.reposts, ...(note.ownRepost ? [note.ownRepost] : [])]
    .map((event) => ({
      ...event,
      act: mockAct(
        world,
        note.id,
        event.by.author,
        (note.eventKind ?? 1) === 1 ? 6 : 16,
        query.account ?? '',
        undefined,
        event.at,
      ),
    }))
    .sort((a, b) => b.at - a.at || b.act.id.localeCompare(a.act.id));
  const seen = new Set<string>();
  return events.slice(0, 6000).flatMap(({ by, at, act }) => {
    const key = by.author.pubkey;
    if (
      seen.has(key) ||
      (query.account &&
        world.state.mutes.some(
          (mute) =>
            (mute.k === 'person' && mute.pubkey === key) ||
            (mute.k === 'thread' && mute.id === act.id),
        ))
    )
      return [];
    seen.add(key);
    return [{ kind: 'reposters', key, author: by.author, at, act }];
  });
}

export function ownRepost(note: MNote, by?: Person, at = 0): void {
  note.mineReposted = !!by;
  note.ownRepost = by ? (note.ownRepost ?? { by, at }) : undefined;
}
