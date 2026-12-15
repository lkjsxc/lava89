// One beat of the mock world's own life: a note arrives, a count grows and channels chatter.
import { chatter } from './channels.ts';
import type { Core } from './engine.ts';
import { FILLER } from './fixtures-notes.ts';
import { byHandle } from './people.ts';

export function createTick(core: Core): () => void {
  const world = core.world;
  let beat = 0;
  return () => {
    beat++;
    const recent = world.notes.slice(0, 30);
    const liked = recent[(beat * 7) % recent.length];
    if (liked && beat % 2 === 0) {
      const r = liked.reactions.get('❤️') ?? { count: 0, mine: false };
      liked.reactions.set('❤️', { ...r, count: r.count + 1 });
      core.changed(liked.id);
    }
    if (beat % 4 === 2) chatter(core, beat);
    if (beat % 3 !== 0) return;
    const [by, text] = FILLER[(beat * 5) % FILLER.length] ?? ['aoi', ''];
    const own = world.notes.find((n) => n.by.author.pubkey === core.me() && !n.channel);
    core.arrived(world.arrive(byHandle(by), text, core.now(), { partial: false, re: own?.id }));
    core.resync((q) => q.source === 'notifications', true);
  };
}
