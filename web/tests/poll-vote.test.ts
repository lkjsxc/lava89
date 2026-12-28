import { afterEach, expect, it, vi } from 'vitest';
import type { ActResult } from '../src/engine/client.ts';
import type { Poll } from '../src/engine/protocol.ts';
import { createSettings } from '../src/shared/settings.ts';
import { createSignal } from '../src/shared/signal.ts';
import { pollBlock, syncPoll } from '../src/views/note-poll.ts';
import type { ViewEnv } from '../src/views/registry.ts';

let polls = 0;
/** A poll nobody has picked in yet: what was picked outlives one drawing on purpose. */
const fresh = (): string => `poll-${++polls}`;
const poll = (extra: Partial<Poll> = {}): Poll => ({
  options: ['a', 'b', 'c'].map((id) => ({
    id,
    segments: [{ k: 'text', text: id }],
    votes: id === 'a' ? 2 : 0,
    mine: false,
  })),
  multiple: false,
  voters: 2,
  read: 'yes',
  ...extra,
});
const voted = (base: Poll, ...ids: string[]): Poll => ({
  ...base,
  options: base.options.map((o) => ({ ...o, mine: ids.includes(o.id) })),
});
function setup(signer: 'local' | 'none' = 'local') {
  const settle: ((r: ActResult) => void)[] = [];
  const act = vi.fn((_: unknown) => new Promise<ActResult>((done) => settle.push(done)));
  const layer = document.body.appendChild(document.createElement('div'));
  const env = {
    instance: 'vote-test',
    layer,
    settings: createSettings(),
    engine: {
      accounts: createSignal({ active: 'me', accounts: [{ author: { pubkey: 'me' }, signer }] }),
      info: createSignal(undefined),
      me: () => 'me',
      act,
    },
    open: vi.fn(),
  } as unknown as ViewEnv;
  const answer = async (ok: boolean): Promise<void> => {
    settle.shift()?.({ t: 'result', req: 'r', ok, ...(ok ? {} : { error: { code: 'offline' } }) });
    await new Promise((done) => setTimeout(done));
  };
  const draw = (value: Poll, id: string): HTMLElement =>
    document.body.appendChild(pollBlock(value, env, false, id));
  return { env, act, answer, draw, layer };
}
const press = (el: HTMLElement, at: number): void =>
  el.querySelector<HTMLButtonElement>(`[data-f="poll-${at}"]`)?.click();
const send = (el: HTMLElement): HTMLButtonElement => {
  const button = el.querySelector<HTMLButtonElement>('[data-f="poll-send"]');
  if (!button) throw new Error('no send button');
  return button;
};
const marked = (el: HTMLElement): (string | undefined)[] =>
  [...el.querySelectorAll('.popts .mine')].map(
    (line) => line.querySelector('.plabel')?.textContent ?? undefined,
  );
afterEach(() => document.body.replaceChildren());

it('publishes nothing until the pick is sent, and says it is public first', async () => {
  const { act, answer, draw } = setup();
  const id = fresh();
  const el = draw(poll(), id);
  expect(send(el).hidden).toBe(true);
  press(el, 1);
  press(el, 2);
  expect(marked(el)).toEqual(['c']);
  expect(act).not.toHaveBeenCalled();
  expect(el.querySelector('.psaid')?.textContent).toBe('Votes are public');
  send(el).click();
  send(el).click();
  press(el, 0);
  expect(act).toHaveBeenCalledTimes(1);
  expect(act).toHaveBeenCalledWith({
    a: 'publish',
    as: 'me',
    what: { k: 'vote', id, options: ['c'] },
  });
  expect(send(el).disabled).toBe(true);
  syncPoll(el, voted(poll({ voters: 3 }), 'c'));
  await answer(true);
  expect(marked(el)).toEqual(['c']);
  expect(send(el).hidden).toBe(true);
  expect(el.querySelector('.psaid')?.textContent).toMatch(/^3 voted/);
});

it('changes a vote, and leaves it standing when the pick is undone', () => {
  const { draw } = setup();
  const el = draw(voted(poll(), 'a'), fresh());
  press(el, 1);
  expect(send(el).textContent).toBe('Change vote');
  press(el, 1);
  expect(marked(el)).toEqual(['a']);
  expect(send(el).hidden).toBe(true);
});

it('takes several choices where the poll does, in its order', () => {
  const { act, draw } = setup();
  const id = fresh();
  const el = draw(poll({ multiple: true }), id);
  press(el, 2);
  press(el, 0);
  send(el).click();
  expect(act.mock.calls[0]?.[0]).toMatchObject({ what: { k: 'vote', id, options: ['a', 'c'] } });
});

it('keeps the pick to try again when no relay took it, in every tile that shows the poll', async () => {
  const { act, answer, draw, layer } = setup();
  const id = fresh();
  const [el, other] = [draw(poll(), id), draw(poll(), id)];
  press(el, 1);
  expect(marked(other)).toEqual(['b']);
  send(other).click();
  await answer(false);
  expect(layer.textContent).toContain('Your vote was not sent');
  expect(marked(el)).toEqual(['b']);
  expect(send(el).disabled).toBe(false);
  send(el).click();
  expect(act).toHaveBeenCalledTimes(2);
});

it('is only read once it has ended, inside a quote, and without a key to sign', () => {
  const { env, draw } = setup();
  const ended = draw(voted(poll({ endsAt: Date.now() - 1000 }), 'a'), fresh());
  expect(ended.querySelector('button')).toBeNull();
  expect(ended.querySelectorAll('.pmine')).toHaveLength(1);
  expect(pollBlock(poll(), env, true).querySelector('button')).toBeNull();
  const reader = setup('none');
  const el = reader.draw(poll(), fresh());
  press(el, 0);
  expect(marked(el)).toEqual([]);
  expect(reader.layer.textContent).not.toBe('');
});
