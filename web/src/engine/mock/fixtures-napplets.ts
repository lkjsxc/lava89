// Napplet manifests of the people the mock reader follows (and the reader's own): what Napplet Home lists.
// They are notes only for the applet read (`mockAppletMatch`); no feed lists them. No mock event is signed.
import type { NoteSpec } from './fixtures-notes.ts';
import type { MNote } from './world.ts';

export const NAPPLET_FIXTURES: readonly (readonly [
  handle: string,
  title: string,
  text: string,
  tag?: string,
])[] = [
  ['aoi', 'Sketch pad', 'Draw with one finger and share the picture'],
  ['aoi', 'Moon phase', "Tonight's moon and the next full moon"],
  ['kenji', 'Pomodoro', 'Work and break intervals with a quiet chime'],
  ['kenji', 'Unit converter', 'Length, weight and temperature'],
  ['kenji', 'Dice', 'Roll up to six dice'],
  ['mio', 'Kanji of the day', '今日の漢字と読み方'],
  ['komorebi', 'Habit grid', 'A year of days you kept a habit', 'productivity'],
  ['priya', 'Word ladder', 'Find a path between two words', 'games'],
  ['hiroshi', 'Star map', 'Explore the night sky', 'science'],
  ['yuki', 'Daily journal', 'A private page for each day', 'productivity'],
  ['lena', 'Type specimen', 'Compare typefaces and letter spacing', 'design'],
  ['sam', 'Pocket calculator', 'A simple expression calculator', 'tools'],
  ['ada', 'Seed planner', 'Dates for sowing and harvest', 'garden'],
  ['mio', 'Palette', 'Build a small colour palette', 'design'],
  ['aoi', 'Sketch pad', 'An updated drawing surface with undo', 'design'],
];

export function addNappletFixtures(
  base: number,
  idOf: (n: number) => string,
  make: (spec: NoteSpec, id: string, at: number) => MNote,
  add: (note: MNote) => MNote,
): void {
  for (const [i, [by, title, text, tag]] of NAPPLET_FIXTURES.entries()) {
    const n = make({ by, ago: 0, text }, idOf(9870 + i), base - (i === 14 ? 2 : 30 + i) * 3600_000);
    n.eventKind = 35129;
    n.napplet = {
      title,
      identifier: title.toLowerCase().replace(/\W+/g, '-'),
      tags: [tag ?? 'tools'],
    };
    add(n);
  }
}
