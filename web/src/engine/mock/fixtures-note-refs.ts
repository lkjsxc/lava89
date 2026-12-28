// A note whose quotes are written between its paragraphs, the way the engine sends it (Quote.place): one alone on its
// line, one inside a sentence (the engine leaves its link there), one that is gone, and one named only by a q tag. The
// words around a card alone on its line no longer hold it; the engine lifted it out. No real events.
import type { Quote, ReferenceSegment, Segment } from '../protocol.ts';
import { photo } from './art.ts';
import type { NoteSpec } from './fixtures-notes.ts';
import { byHandle } from './people.ts';
import type { MNote } from './world.ts';
import { segment } from './world.ts';

const text = (value: string): Segment => ({ k: 'text', text: value });

function post(id: string, handle: string, at: number, body: string, picture = false): Quote {
  return {
    state: 'ok',
    id,
    author: byHandle(handle).author,
    at,
    segments: segment(body),
    media: picture ? [{ type: 'image', url: photo(900, 600, 120), w: 900, h: 600 }] : [],
  };
}

export function addNoteRefFixtures(
  base: number,
  minute: number,
  idOf: (n: number) => string,
  make: (spec: NoteSpec, id: string, at: number) => MNote,
  add: (note: MNote) => MNote,
): void {
  const at = base - 15 * 24 * 60 * minute;
  const first = post(
    idOf(9721),
    'kenji',
    at - 90 * minute,
    'Relay retention, second draft: keep a week, drop the rest, and say so.',
  );
  const second = post(
    idOf(9722),
    'mio',
    at - 300 * minute,
    'Last light on the ridge. Slow shutter, a borrowed tripod.',
    true,
  );
  const tagged = post(idOf(9724), 'sakura', at - 600 * minute, '霜の朝。庭の写真はまたこんど。');
  const inline: ReferenceSegment = {
    k: 'ref',
    bech32: `nevent1${second.id.slice(0, 58)}`,
    text: 'みお: …',
    fallback: { kind: 'note', author: 'みお' },
    quote: second,
  };
  const written = `nevent1qvzqqqqqqypzq${first.id.slice(0, 48).replace(/[1bio]/g, 'q')}${first.id.slice(0, 40).replace(/[1bio]/g, 'z')}`;
  const note = make({ by: 'yuki', ago: 0, text: '' }, idOf(9720), at);
  add({
    ...note,
    text: 'Two posts changed how I run my relay.',
    segments: [
      text('Two posts changed how I run my relay.\n'),
      // first: alone on its line, lifted out by the engine (place 1)
      text('\nThis one I read twice: '),
      inline, // second: inside a sentence: its link, then its place (3)
      text(' It still holds up.\nThe third was deleted before I saved it:\n'),
      // gone: alone on its line (place 4)
      text('\nThat is the list.\nIts address, as text: '),
      // Written without nostr: the string itself, a link and no card (owner Post 434032).
      { k: 'ref', bech32: written, text: written, written: true },
      text(' for the notes.'),
    ],
    quotes: [
      { ...first, place: 1 },
      { ...second, place: 3 },
      { state: 'deleted', id: idOf(9723), place: 4 },
      tagged, // a q tag alone: no place, after the words
    ],
  });
}
