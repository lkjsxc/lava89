import type { ReplyParent } from '../protocol.ts';
import type { NoteSpec } from './fixtures-notes.ts';
import type { MNote } from './world.ts';

/** Stable IDs reserved for direct-parent UI verification. */
export function addReplyFixtures(
  base: number,
  min: number,
  idOf: (n: number) => string,
  make: (s: NoteSpec, id: string, at: number) => MNote,
  add: (n: MNote) => MNote,
): void {
  const at = (i: number) => base - (110 + i) * min;
  add(
    make(
      {
        by: 'komorebi',
        ago: 0,
        text: 'Reply context: original with media',
        media: [[640, 480, 120, 'Reply fixture image']],
      },
      idOf(9800),
      at(20),
    ),
  );
  add({
    ...make({ by: 'aoi', ago: 0, text: 'Reply context: direct answer' }, idOf(9801), at(1)),
    re: idOf(9800),
    replyFixture: true,
  });
  add({
    ...make({ by: 'kenji', ago: 0, text: 'Reply context: chained answer' }, idOf(9802), at(0)),
    re: idOf(9801),
    replyFixture: true,
  });
  const states = [
    'missing',
    'deleted',
    'muted',
    'loading',
    'expired',
    'error',
  ] as const satisfies readonly ReplyParent['state'][];
  states.forEach((state, i) =>
    add({
      ...make({ by: 'aoi', ago: 0, text: `Reply context: ${state}` }, idOf(9810 + i), at(i + 2)),
      re: idOf(9820 + i),
      replyState: state,
      replyFixture: true,
    }),
  );
}
