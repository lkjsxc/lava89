import { expect, test } from 'vitest';
import { noteRef } from '../src/shared/note-id.ts';

test('v', () => {
  expect(noteRef('7e7e9c42a91bfef19fa929e5fda1b72e0ebc1a4c1141673e2794234d86addf4e', 'npub')).toBe(
    'npub10elfcs4fr0l0r8af98jlmgdh9c8tcxjvz9qkw038js35mp4dma8qzvjptg',
  );
});
