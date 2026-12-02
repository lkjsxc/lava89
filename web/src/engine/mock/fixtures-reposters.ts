import type { NoteSpec } from './fixtures-notes.ts';
import { byHandle, type Person } from './people.ts';
import type { MNote } from './world.ts';

export const REPOSTER_FIXTURES = { empty: 9850, one: 9851, many: 9852, generic: 9853 } as const;

export function addReposterFixtures(
  base: number,
  idOf: (n: number) => string,
  make: (spec: NoteSpec, id: string, at: number) => MNote,
  add: (note: MNote) => MNote,
): void {
  const aoi = byHandle('aoi');
  const long = (i: number): Person => ({
    ...aoi,
    handle: `reposter-${i}`,
    author: {
      ...aoi.author,
      pubkey: idOf(20000 + i),
      npub: `npub1${idOf(20000 + i).slice(0, 58)}`,
      name:
        i === 0
          ? 'Alexandria Rose with a deliberately very long display name'
          : `Reposter ${i + 1}`,
      picture: undefined,
      nip05: undefined,
    },
  });
  for (const [kind, number] of Object.entries(REPOSTER_FIXTURES)) {
    const at = base - 48 * 3600_000;
    const n = make({ by: 'komorebi', ago: 0, text: `Reposter fixture: ${kind}` }, idOf(number), at);
    if (kind === 'one' || kind === 'generic') n.reposts = [{ by: aoi, at: at + 1000 }];
    if (kind === 'many') {
      n.reposts = Array.from({ length: 65 }, (_, i) => ({ by: long(i), at: at + (70 - i) * 1000 }));
      n.reposts.push({ by: long(0), at: at + 1000 });
    }
    if (kind === 'generic') {
      n.eventKind = 30311;
      n.face = { type: 'generic', form: 'text', tags: [], moreTags: 0 };
    }
    add(n);
  }
}
