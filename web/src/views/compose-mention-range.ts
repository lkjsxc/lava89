import type { Mention } from '../engine/protocol.ts';

// An edit crossing a selected name dissolves that mention; edits elsewhere move the range with the text.
export function adjustMentions(mentions: Mention[], previous: string, next: string): Mention[] {
  let from = 0;
  while (from < previous.length && from < next.length && previous[from] === next[from]) from++;
  let oldEnd = previous.length,
    newEnd = next.length;
  while (oldEnd > from && newEnd > from && previous[oldEnd - 1] === next[newEnd - 1]) {
    oldEnd--;
    newEnd--;
  }
  const shift = newEnd - oldEnd;
  return mentions
    .flatMap((m) => {
      if (oldEnd <= m.start) return [{ ...m, start: m.start + shift, end: m.end + shift }];
      if (from >= m.end && !(from === m.end && /\S/.test(next.slice(from, newEnd)))) return [m];
      return [];
    })
    .filter((m) => next.slice(m.start, m.end) === m.label);
}
