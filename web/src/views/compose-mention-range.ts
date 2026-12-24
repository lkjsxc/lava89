import type { Mention } from '../engine/protocol.ts';

// An edit crossing a selected name dissolves that mention; edits elsewhere move the range with the text. The caret sits
// at the end of what was just typed or deleted; without it, deleting the first of two alike names reads as deleting
// the second, and the person taken out would be the one notified.
export function adjustMentions(
  mentions: Mention[],
  previous: string,
  next: string,
  caret = next.length,
): Mention[] {
  let oldEnd = previous.length,
    newEnd = next.length;
  const after = next.slice(caret);
  if (after.length <= previous.length && previous.endsWith(after)) {
    oldEnd -= after.length;
    newEnd = caret;
  }
  let from = 0;
  while (from < oldEnd && from < newEnd && previous[from] === next[from]) from++;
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
