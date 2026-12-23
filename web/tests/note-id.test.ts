import { expect, test } from 'vitest';
import { noteRef, refId } from '../src/shared/note-id.ts';

test('v', () => {
  expect(noteRef('7e7e9c42a91bfef19fa929e5fda1b72e0ebc1a4c1141673e2794234d86addf4e', 'npub')).toBe(
    'npub10elfcs4fr0l0r8af98jlmgdh9c8tcxjvz9qkw038js35mp4dma8qzvjptg',
  );
});

test('reads the id back from a note or an nevent, and nothing from other references', () => {
  const id = '7e7e9c42a91bfef19fa929e5fda1b72e0ebc1a4c1141673e2794234d86addf4e';
  expect(refId(noteRef(id) ?? '')).toBe(id);
  expect(
    refId(
      'nevent1qqs8ul5ug253hlh3n75jne0a5xmjur4urfxpzst88cnegg6ds6ka7nspzdmhxue69uhhyetvv9ujuetcv9khqmr9z38gc3',
    ),
  ).toBe(id);
  expect(refId(noteRef(id, 'npub') ?? '')).toBeUndefined();
  expect(refId('note1short')).toBeUndefined();
});
