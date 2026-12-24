// Names are relay text: drawn on one line, and cut inside the interface's own sentences.
import { expect, it } from 'vitest';
import { PADDED_NAME } from '../src/engine/mock/fixtures-stress.ts';
import type { Author } from '../src/engine/protocol.ts';
import { cutName, oneLine, SAID } from '../src/shared/names.ts';
import { displayName, plainName, saidName } from '../src/views/parts.ts';
import { profileName } from '../src/views/profile-name.ts';
import type { ViewEnv } from '../src/views/registry.ts';

const who = (name: string): Author => ({
  pubkey: 'a'.repeat(64),
  npub: `npub1${'q'.repeat(58)}`,
  name,
});

it('padding and line breaks in a name become one space; a lone wide space stays', () => {
  expect(oneLine('  Sam\n\n\u3000\u3000**Note:**\u2028x ')).toBe('Sam **Note:** x');
  expect(oneLine('山田\u3000太郎')).toBe('山田\u3000太郎');
  expect(oneLine(`A${'\u3164'.repeat(9)}B`)).toBe('A B');
  expect(plainName(who(PADDED_NAME))).toMatch(/^田中さくら \*\*お知らせ:\*\* この名前は/);
  expect(displayName(who(PADDED_NAME)).join('')).not.toMatch(/\n|\u3000/);
});

it('a name that draws nothing is shown as the short npub', () => {
  expect(plainName(who('\u3164\u2800'))).toBe('npub1qqqqq…qqqq');
});

it('a sentence takes a cut name, by columns, never through an emoji', () => {
  expect(saidName(who('Sam Rivera'))).toBe('Sam Rivera');
  expect(cutName('a'.repeat(SAID))).toBe('a'.repeat(SAID));
  expect(cutName('a'.repeat(SAID + 1))).toBe(`${'a'.repeat(SAID)}…`);
  expect(cutName('あ'.repeat(40))).toBe(`${'あ'.repeat(SAID / 2)}…`);
  expect(cutName('👨‍👩‍👧‍👦'.repeat(20), 4)).toBe('👨‍👩‍👧‍👦👨‍👩‍👧‍👦…');
  expect(cutName(':neko:'.repeat(20), 4)).toBe(':neko::neko:…');
  // The short name its writer set apart is the name; padding or a break marks where it ends.
  expect(saidName(who(PADDED_NAME))).toBe('田中さくら…');
  expect(saidName(who('Sam\nand more'))).toBe('Sam…');
  expect(saidName(who(':neko:'))).toBe('npub1qqqqq…qqqq');
});

it('a profile folds a paragraph of a name, and a redraw keeps it unfolded', () => {
  const env = {} as ViewEnv;
  expect(profileName(who('Sam Rivera'), env)[1]).toBeNull();
  const [name, toggle] = profileName(who(PADDED_NAME), env);
  expect(name?.textContent).toMatch(/…$/);
  expect(name?.title).toBe(plainName(who(PADDED_NAME)));
  toggle?.click();
  expect(name?.textContent).toBe(oneLine(PADDED_NAME));
  expect(profileName(who(PADDED_NAME), env)[0]?.textContent).toBe(oneLine(PADDED_NAME));
});
