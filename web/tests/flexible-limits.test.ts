// Post 346645 presentation: budgets the engine reports instead of fixed caps are shown, never silent.
import { afterEach, expect, it, vi } from 'vitest';
import type { EmojiRow, LiveRow, SubState } from '../src/engine/protocol.ts';
import * as emojiSource from '../src/shared/emoji-table.ts';
import { setLang, t } from '../src/shared/i18n.ts';
import { openEmojiPicker } from '../src/views/emoji-picker.ts';
import { emojiSections } from '../src/views/emoji-sections.ts';
import { livePeople } from '../src/views/live-parts.ts';
import { setup as actsSetup, other } from './acts-fixture.ts';
import { setup } from './wishes-support.ts';

afterEach(() => {
  window.dispatchEvent(new Event('blur'));
  document.body.replaceChildren();
  vi.restoreAllMocks();
  setLang('en');
});

const rows = (n: number): EmojiRow[] =>
  Array.from({ length: n }, (_, i) => ({
    kind: 'emoji',
    key: `emoji:30030:a:s:e${i}:h`,
    code: `e${i}`,
    url: `https://images.test/${i}.png`,
    source: '30030:a:s',
    set: 'Small set',
  })) as unknown as EmojiRow[];
const ids = (list: { id: string }[]): string[] => list.map((s) => s.id);

it('says the list names more sets than are read, whatever the row count, in the tab and in search', () => {
  setLang('en');
  const small = emojiSections(rows(3), undefined, [], '', false, true);
  const at = ids(small).indexOf('custom:sets');
  expect(small[at - 1]?.label).toBe('Small set');
  expect(small[at]?.note).toBe(
    'Your emoji list names more than 32 sets. The first 32 are shown here.',
  );
  expect(ids(small)).not.toContain('custom:bound');
  // No set has arrived yet: the help line stays and the coverage line follows it.
  const none = ids(emojiSections([], undefined, [], '', false, true));
  expect(none.indexOf('custom:sets')).toBe(none.indexOf('custom') + 1);
  for (const customFirst of [true, false]) {
    const found = ids(emojiSections(rows(3), undefined, [], 'e1', customFirst, true));
    expect(found.indexOf('custom:sets')).toBe(found.indexOf('found:custom') + 1);
  }
  expect(ids(emojiSections(rows(3), undefined, [], ''))).not.toContain('custom:sets');
  setLang('ja');
  expect(
    emojiSections([], undefined, [], '', false, true).find((s) => s.id === 'custom:sets')?.note,
  ).toBe(
    'マイ絵文字のリストには32個を超えるセットがあります。ここには最初の32個を表示しています。',
  );
});

it('draws and clears the set coverage line as the engine state changes', () => {
  vi.spyOn(emojiSource, 'emojiTableNow').mockReturnValue(emojiSource.COMMON);
  const { env, el, requests } = setup();
  const anchor = document.createElement('button');
  el.append(anchor);
  openEmojiPicker(env, anchor, vi.fn());
  const emoji = requests.findLast((r) => r.query.source === 'emoji' && !r.closed);
  if (!emoji?.handlers.state) throw new Error('the picker does not read the emoji state');
  const line = () => env.layer.querySelector('.egroup[data-section="custom:sets"] .enote');
  emoji.handlers.rows(rows(2), true, true);
  expect(env.layer.querySelector('.egroup[data-section="30030:a:s"]')).not.toBeNull();
  expect(line()).toBeNull();
  emoji.handlers.state({ phase: 'live', limited: true } as SubState);
  expect(line()?.textContent).toContain('more than 32 sets');
  emoji.handlers.state({ phase: 'live' } as SubState);
  expect(line()).toBeNull();
});

const stream = (over: Partial<LiveRow>): LiveRow =>
  ({
    kind: 'live',
    key: 'live:x',
    host: other,
    people: [],
    topics: [],
    ...over,
  }) as LiveRow;

it('follows the participant faces with the number the engine counted beyond them', () => {
  setLang('en');
  const { env } = actsSetup();
  const six = Array.from({ length: 6 }, (_, i) => ({ ...other, pubkey: String(i).repeat(64) }));
  const many = livePeople(stream({ people: six, participantCount: 47 }), env);
  expect(many?.querySelectorAll('.av')).toHaveLength(6);
  expect(many?.querySelector('.lmore')?.textContent).toBe('+41');
  expect(many?.querySelector('.lmore')?.getAttribute('title')).toBe(
    '41 more people take part in this stream',
  );
  expect(
    livePeople(stream({ people: six, participantCount: 6 }), env)?.querySelector('.lmore'),
  ).toBeNull();
  expect(livePeople(stream({ people: six }), env)?.querySelector('.lmore')).toBeNull();
  expect(livePeople(stream({}), env)).toBeNull();
  setLang('ja');
  expect(
    livePeople(stream({ people: six, participantCount: 7 }), env)
      ?.querySelector('.lmore')
      ?.getAttribute('title'),
  ).toBe('このほかに1人が参加しています');
});

it('describes the relay budget shared by the whole feed', () => {
  setLang('en');
  expect(t('custom.relayLimit')).toBe('A feed can name up to 20 different relays in all.');
  setLang('ja');
  expect(t('custom.relayLimit')).toBe('一つのフィードで指定できるリレーは、全部で20か所までです。');
});
