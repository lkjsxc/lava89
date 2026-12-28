import { afterEach, expect, it } from 'vitest';
import type { Author } from '../src/engine/protocol.ts';
import { attribute, moreText } from '../src/shared/attribution.ts';
import { setLang } from '../src/shared/i18n.ts';

const who = (name: string, followed?: boolean): Author => ({
  pubkey: name.padEnd(64, '0'),
  npub: `npub-${name}`,
  name,
  ...(followed === undefined ? {} : { followed }),
});
afterEach(() => setLang('en'));

it('names nobody for no actor and keeps one actor unchanged', () => {
  expect(attribute([])).toBeNull();
  expect(attribute([who('alice')])).toEqual({ named: who('alice'), more: 0 });
  expect(moreText(0)).toBe('');
});

it('names the most recent actor, counting the sent actors and the others', () => {
  const got = attribute([who('alice'), who('bob'), who('carol')], 2);
  expect(got?.named.name).toBe('alice');
  expect(got?.more).toBe(4);
});

it('prefers the most recent actor the reader follows', () => {
  const got = attribute([who('alice', false), who('bob', true), who('carol', true)]);
  expect(got?.named.name).toBe('bob');
  expect(got?.more).toBe(2);
});

it('says "Alice and 1 other" / "Alice and 3 others" in English', () => {
  setLang('en');
  expect(`alice${moreText(1)}`).toBe('alice and 1 other');
  expect(`alice${moreText(3)}`).toBe('alice and 3 others');
});

it('counts everyone, the named one too, in Japanese: 「alice ら2人」 / 「alice ら4人」', () => {
  setLang('ja');
  expect(`alice${moreText(1)}`).toBe('alice ら2人');
  expect(`alice${moreText(3)}`).toBe('alice ら4人');
});
