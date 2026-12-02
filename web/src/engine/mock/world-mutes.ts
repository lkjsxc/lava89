import type { MuteTarget } from '../protocol.ts';
import type { MNote } from './world.ts';

export function mutedReason(mutes: readonly MuteTarget[], n: MNote): string | undefined {
  const m = mutes.find((m) => {
    if (m.k === 'person') return m.pubkey === n.by.author.pubkey;
    if (m.k === 'word') return n.text.toLowerCase().includes(m.word.toLowerCase());
    if (m.k === 'hashtag') return n.segments.some((s) => s.k === 'hashtag' && s.tag === m.tag);
    return m.id === n.id || m.id === n.re;
  });
  return m && `muted-${m.k}`;
}
