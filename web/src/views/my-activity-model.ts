import type { ActivityReceipt, ActivityVerb } from '../engine/my-activity-local.ts';
import type { Author, Row } from '../engine/protocol.ts';
import { fullText } from './note-text.ts';

export type ActivityItem = ActivityReceipt & {
  readonly snippet?: string;
  readonly author?: Author;
};
export type ActivityFilter = 'all' | 'posts' | 'reactions' | 'reposts' | 'zaps' | 'follows';
export const filters: readonly ActivityFilter[] = [
  'all',
  'posts',
  'reactions',
  'reposts',
  'zaps',
  'follows',
];
export function matchesActivity(item: ActivityItem, filter: ActivityFilter): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'posts':
      return item.verb === 'post' || item.verb === 'reply';
    case 'reactions':
      return item.verb === 'reaction';
    case 'reposts':
      return item.verb === 'repost';
    case 'zaps':
      return item.verb === 'zap';
    case 'follows':
      return ['follow', 'unfollow', 'mute', 'unmute', 'privateMute', 'followList'].includes(
        item.verb,
      );
  }
}
const listKinds = new Set([
  10002, 10003, 10015, 10030, 30000, 30002, 30003, 30004, 30005, 30015, 30030, 39089,
]);
export function projectActivity(
  rows: readonly Row[],
  account: string,
  local: readonly ActivityReceipt[],
): ActivityItem[] {
  const remote: ActivityItem[] = [];
  for (const row of rows) {
    if (row.kind !== 'note' || row.author.pubkey !== account || row.hidden || row.revealed)
      continue;
    const kind = row.eventKind ?? 1;
    const base = { event: row.id, at: row.at };
    let verb: ActivityVerb;
    if ([1, 42, 1111, 30023].includes(kind)) verb = row.replyTo || kind === 1111 ? 'reply' : 'post';
    else if (kind === 7) verb = 'reaction';
    else if (kind === 6 || kind === 16) verb = 'repost';
    else if (kind === 9321) verb = 'zap';
    else if (kind === 3) verb = 'followList';
    else if (kind === 10000) verb = row.face?.form === 'empty' ? 'mute' : 'privateMute';
    else if (kind === 10001) verb = 'pinList';
    else if (listKinds.has(kind)) verb = 'list';
    else continue;
    const content = verb === 'post' || verb === 'reply' || verb === 'reaction' || verb === 'repost';
    const linked = row.eventContext?.find(
      (ref) => ref.relation === 'reaction' || ref.relation === 'repost',
    );
    const note = linked?.state === 'ok' ? linked.note : row;
    const safe =
      (verb === 'post' || verb === 'reply' || linked?.state === 'ok') &&
      !note.hidden &&
      !note.revealed &&
      note.cw === undefined &&
      row.cw === undefined;
    remote.push({
      ...base,
      verb,
      ...(content ? { target: linked?.id ?? row.id } : {}),
      ...(content && safe
        ? {
            snippet: (note.article?.title ?? fullText(note)).replace(/\s+/g, ' ').slice(0, 200),
            author: note.author,
          }
        : {}),
    });
  }
  const recorded = new Set(local.map((r) => r.event).filter(Boolean));
  return [...local, ...remote.filter((r) => !recorded.has(r.event))].sort((a, b) => b.at - a.at);
}
