// Names are relay text: drawn on one line, and cut inside the interface's own sentences.
import { expect, it } from 'vitest';
import { PADDED_NAME } from '../src/engine/mock/fixtures-stress.ts';
import type { Author } from '../src/engine/protocol.ts';
import { cutName, oneLine, SAID } from '../src/shared/names.ts';
import { adjustMentions } from '../src/views/compose-mention-range.ts';
import { displayName, plainName, saidName } from '../src/views/parts.ts';
import { profileName } from '../src/views/profile-name.ts';
import type { ViewEnv } from '../src/views/registry.ts';
import { tellApart } from '../src/views/tell-apart.ts';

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

it('an ornament around a name is not the name', () => {
  expect(saidName(who('✨\n田中さくら\n✨'))).toBe('田中さくら…');
  expect(saidName(who('★    Sam Rivera    ★'))).toBe('Sam Rivera…');
  expect(saidName(who('Sam\n:neko:and more'))).toBe('Sam…');
  expect(saidName(who('✨✨'))).toBe('✨✨');
});

it('stacked marks and turned text stay inside the cut; what draws nothing is no name', () => {
  expect(cutName(`Z${'\u0301'.repeat(1900)}`).length).toBeLessThan(SAID * 8 + 2);
  expect(saidName(who(`\u202E${'a'.repeat(40)}\u202C`))).toBe(`${'a'.repeat(SAID)}…`);
  for (const none of ['\u00AD', '\u200E\u200F', '\u115F\u1160', '\u200D'])
    expect(plainName(who(none))).toMatch(/^npub1/);
});

it('2000 blanks inside a name cost a feed nothing', () => {
  const name = who(`a${'\u3000'.repeat(1998)}b`);
  const from = performance.now();
  for (let i = 0; i < 100; i++) plainName(name), saidName(name), displayName(name);
  expect(performance.now() - from).toBeLessThan(500); // quadratic trimming took about 5 s
});

it('people a cut name cannot tell apart take the end of their key', () => {
  const [a, b] = ['東京', '大阪'].map((city, i) => ({
    ...who(`木漏れ日（開発）検証用のアカウント ${city}`),
    pubkey: String(i).repeat(64),
    npub: `npub1${'q'.repeat(50)}${i}xyz`,
  })) as [Author, Author];
  expect(tellApart(a, [a, b])).toBe('木漏れ日（開発）検証用のアカ… (0xyz)');
  expect(tellApart(a, [a])).toBe('木漏れ日（開発）検証用のアカ…');
});

it('deleting the first of two alike mentions keeps the second person', () => {
  const at = (start: number, pubkey: string) => ({ start, end: start + 4, label: '@Sam', pubkey });
  const both = [at(0, 'first'), at(5, 'second')];
  expect(adjustMentions(both, '@Sam @Sam ', '@Sam ', 0)).toEqual([at(0, 'second')]);
  expect(adjustMentions(both, '@Sam @Sam ', '@Sam ', 5)).toEqual([at(0, 'first')]);
});
