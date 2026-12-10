import { afterEach, expect, it, vi } from 'vitest';
import { actLog } from '../src/engine/mock/act-targets.ts';
import { actControls } from '../src/views/act-controls.ts';
import { actionRow } from '../src/views/note-actions.ts';
import { installQuickReactions } from '../src/views/quick-reaction-owner.ts';
import { actor, note, setup, targetAct } from './acts-fixture.ts';

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
  actLog.length = 0;
});

function signedIn() {
  const { env } = setup();
  const sent: unknown[] = [];
  Object.assign(env.engine, {
    me: () => actor.pubkey,
    accounts: {
      get: () => ({ active: actor.pubkey, accounts: [{ author: actor, signer: 'local' }] }),
      subscribe: () => () => {},
    },
    act: vi.fn(async (a: unknown) => (sent.push(a), { ok: true })),
  });
  return { env, sent };
}

it('is disabled, never aimed at a note, for an act without an exact id', () => {
  const { env, sent } = signedIn();
  const legacy = { ...targetAct(), id: '' };
  const el = actControls(legacy, env);
  document.body.append(el);
  for (const b of el.querySelectorAll<HTMLElement>('button')) {
    expect(b.getAttribute('aria-disabled')).toBe('true');
    b.click();
  }
  expect(sent).toEqual([]);
});

it('publishes once with the exact act id while the engine is answering, and a second press waits to take it back', () => {
  const { env, sent } = signedIn();
  const act = targetAct('repost');
  const el = actControls(act, env);
  document.body.append(el);
  el.querySelector<HTMLElement>('.actx-repost')!.click();
  expect(el.querySelector('.actx-repost')!.getAttribute('aria-pressed')).toBe('true');
  expect(el.querySelector('.actx-repost')!.textContent).toBe('1');
  expect(sent).toEqual([{ a: 'publish', as: actor.pubkey, what: { k: 'repost', id: act.id } }]);
  el.querySelector<HTMLElement>('.actx-react')!.click();
  expect(el.querySelector('.actx-react')!.getAttribute('aria-pressed')).toBe('true');
  el.querySelector<HTMLElement>('.actx-react')!.click();
  expect(el.querySelector('.actx-react')!.getAttribute('aria-pressed')).toBe('false');
  expect(sent).toHaveLength(2);
  // A double click is one press.
  el.querySelector<HTMLElement>('.actx-react')!.dispatchEvent(
    new MouseEvent('click', { bubbles: true, detail: 2 }),
  );
  expect(el.querySelector('.actx-react')!.getAttribute('aria-pressed')).toBe('false');
  expect(env.layer.querySelector('.toast')).toBeNull();
});

it('updates mounted notes and restores the current reaction on a reattached act', async () => {
  const { env, sent } = signedIn();
  const root = document.body;
  const stop = installQuickReactions(root, env.settings);
  env.settings.setAccount(actor.pubkey);
  const reactions = [{ emoji: '+', mine: true, count: 1 }];
  const row = { ...note(), reactions };
  const actions = actionRow(row, env)!;
  const act = actControls({ ...targetAct(), reactions }, env);
  const heart = actions.querySelector<HTMLButtonElement>('.a-heart')!;
  root.append(actions, act);
  try {
    expect(heart.getAttribute('aria-pressed')).toBe('true');
    act.remove();
    env.settings.patch({ quickReaction: { emoji: '⭐' } });
    expect(actions.querySelector('.a-heart')).toBe(heart);
    expect(heart.getAttribute('aria-pressed')).toBe('false');
    expect(heart.querySelector('.qface')?.textContent).toBe('⭐');
    root.append(act);
    await vi.waitFor(() => expect(act.querySelector('.actx-react.qpick')).not.toBeNull());

    heart.click();
    expect(sent).toEqual([
      { a: 'publish', as: actor.pubkey, what: { k: 'reaction', id: row.id, emoji: '⭐' } },
    ]);
    env.settings.patch({ quickReaction: null });
    expect(heart.querySelector('.qface')).toBeNull();
    expect(heart.getAttribute('aria-pressed')).toBe('true');
    expect(act.querySelector('.actx-react')?.getAttribute('aria-pressed')).toBe('true');
  } finally {
    env.settings.patch({ quickReaction: null });
    stop();
    env.settings.dispose();
  }
});
