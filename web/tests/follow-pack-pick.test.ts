import { expect, it } from 'vitest';
import type { FollowPackRow } from '../src/engine/follow-pack-types.ts';
import { followMany, followPacks } from '../src/engine/mock/follow-packs.ts';
import { byHandle } from '../src/engine/mock/people.ts';
import { createWorld } from '../src/engine/mock/world.ts';
import type { PersonRow } from '../src/engine/protocol.ts';
import {
  createPicks,
  exactPack,
  followManyAction,
  fresh,
  shownPeople,
} from '../src/views/follow-pack-pick.ts';
import { other, person, reader } from './acts-fixture.ts';

const ME = reader.pubkey;
const ADDRESS = `39089:${'b'.repeat(64)}:artists`;
const muted = person('Muted', 'd');
const followed = person('Followed', 'e');
const p = (author = other, over: Partial<PersonRow> = {}): PersonRow => ({
  kind: 'person',
  key: author.pubkey,
  author,
  about: '',
  followed: false,
  followsYou: false,
  self: false,
  ...over,
});
const PEOPLE = [
  p(reader, { self: true }),
  p(other),
  p({ ...muted, muted: true }),
  p(followed, { followed: true }),
];
const row = (over: Partial<FollowPackRow> = {}): FollowPackRow => ({
  kind: 'followPack',
  key: '1'.repeat(64),
  address: ADDRESS,
  naddr: null,
  author: person('Author', 'b'),
  title: 'Artists',
  at: 0,
  members: PEOPLE.length,
  followed: 1,
  sample: [],
  limited: false,
  membership: { account: ME, people: PEOPLE },
  ...over,
});

it('selects only from the exact row read for the account in use', () => {
  expect(exactPack([row()], ADDRESS, ME)?.people).toBe(PEOPLE);
  expect(exactPack([row()], ADDRESS, other.pubkey)).toBeUndefined();
  expect(exactPack([row({ address: `${ADDRESS}x` })], ADDRESS, ME)).toBeUndefined();
  expect(exactPack([row({ membership: undefined })], ADDRESS, ME)).toBeUndefined();
  // A visitor's membership is read for no account.
  expect(
    exactPack([row({ membership: { account: null, people: PEOPLE } })], ADDRESS, ''),
  ).toBeDefined();
});

it('never offers the reader, a muted member or someone already followed', () => {
  const at = exactPack([row()], ADDRESS, ME);
  expect(fresh(at).map((r) => r.author.pubkey)).toEqual([other.pubkey]);
  const picks = createPicks();
  picks.bind(at, ME);
  for (const r of PEOPLE) picks.set(r.author.pubkey, true);
  expect(picks.chosen(at)).toEqual([other.pubkey]);
});

it('drops the selection when the row goes or its revision or account changes', () => {
  const picks = createPicks();
  const at = exactPack([row()], ADDRESS, ME);
  picks.bind(at, ME);
  picks.set(other.pubkey, true);
  picks.bind(exactPack([row()], ADDRESS, ME), ME); // a redraw of the same revision keeps it
  expect(picks.chosen(at)).toEqual([other.pubkey]);

  const next = exactPack([row({ key: '2'.repeat(64) })], ADDRESS, ME);
  picks.bind(next, ME);
  expect(picks.chosen(next)).toEqual([]);

  picks.set(other.pubkey, true);
  picks.bind(next, other.pubkey);
  expect(picks.chosen(next)).toEqual([]);

  picks.bind(next, ME);
  picks.set(other.pubkey, true);
  picks.bind(undefined, ME);
  picks.bind(next, ME);
  expect(picks.chosen(next)).toEqual([]);
});

it('sends the exact address and revision with the people chosen', () => {
  const at = exactPack([row()], ADDRESS, ME);
  if (!at) throw new Error('no exact row');
  expect(followManyAction(at, ME, [other.pubkey])).toEqual({
    a: 'follow.many',
    as: ME,
    address: ADDRESS,
    revision: '1'.repeat(64),
    pubkeys: [other.pubkey],
  });
});

it('draws newer names from the list window but keeps membership flags', () => {
  const at = exactPack([row()], ADDRESS, ME);
  if (!at) throw new Error('no exact row');
  const loaded = [
    p({ ...other, name: 'Bob (new name)', muted: true }, { about: 'Paints.', followed: true }),
    p({ ...muted, name: 'Still muted' }),
  ];
  const [, bob, mutedRow] = shownPeople(at, loaded);
  expect(bob?.author.name).toBe('Bob (new name)');
  expect(bob?.about).toBe('Paints.');
  expect(bob?.author.muted).toBeUndefined();
  expect(bob?.followed).toBe(false);
  expect(mutedRow?.author.name).toBe('Still muted');
  expect(mutedRow?.author.muted).toBe(true);
});

it('mock refuses what the engine refuses and carries membership on exact reads', () => {
  const w = createWorld(1794000000000);
  const me = byHandle('komorebi').author.pubkey;
  const pack = followPacks(w, { source: 'follow-packs', account: me })[0];
  if (!pack) throw new Error('no mock pack');
  expect(pack.membership).toBeUndefined();
  const exact = followPacks(w, { source: 'follow-packs', account: me, tag: pack.address })[0];
  expect(exact?.membership?.account).toBe(me);
  expect(exact?.membership?.people).toHaveLength(pack.members);
  const core = { world: w, resync() {} } as never;
  const add = exact?.membership?.people.find((r) => !r.followed && !r.self)?.author.pubkey ?? '';
  const base = { a: 'follow.many' as const, as: me, address: pack.address, revision: pack.key };
  expect(followMany(core, me, { ...base, revision: '0'.repeat(64), pubkeys: [add] })).toBe(false);
  expect(followMany(core, me, { ...base, pubkeys: ['9'.repeat(64)] })).toBe(false);
  expect(followMany(core, me, { ...base, pubkeys: [add] })).toBe(true);
  expect(followMany(core, me, { ...base, pubkeys: [add] })).toBe(false);
});
