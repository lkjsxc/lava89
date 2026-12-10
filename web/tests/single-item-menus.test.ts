// A ⋯ that would open one choice is gone (lead, after owner Post 196288): rows whose only menu item was "Timeline
// around this" rely on their time, which opens the same moment. The browser side is scripts/check-menus.ts.
import { afterEach, expect, it } from 'vitest';
import type { FollowingActivityRow } from '../src/engine/activity-types.ts';
import { createSignal } from '../src/shared/signal.ts';
import { actControls } from '../src/views/act-controls.ts';
import { activityRow } from '../src/views/activity-row.ts';
import { actionRow } from '../src/views/note-actions.ts';
import { actor, note, setup, targetAct } from './acts-fixture.ts';

afterEach(() => document.body.replaceChildren());

/** An engine that serves time windows, so every row's time is a moment button. */
function momentEnv() {
  const { env, open } = setup();
  Object.assign(env.engine, { info: createSignal({ engine: 'mock', version: 30 }) });
  document.body.append(env.layer);
  return { env, open };
}

it('draws a zap in Activity with its time and no ⋯', () => {
  const { env, open } = momentEnv();
  const row: FollowingActivityRow = {
    kind: 'following',
    key: 'zap-1',
    id: 'e'.repeat(64),
    actor,
    type: 'zap',
    others: 0,
    at: 1794000000000,
    note: note(),
  };
  const el = activityRow(row, env);
  const who = el.querySelector('.actwho')!;
  expect(who.querySelector('.actx-more, [aria-haspopup="menu"]')).toBeNull();
  who.querySelector<HTMLElement>('.tmoment')!.click();
  expect(open).toHaveBeenCalledWith(
    'their-home',
    expect.objectContaining({ pubkey: actor.pubkey, at: row.at }),
    expect.anything(),
  );
});

it('gives a reaction, repost or zap drawn as a row no action line', () => {
  const { env } = momentEnv();
  for (const eventKind of [6, 7, 16, 9735])
    expect(actionRow({ ...note(), eventKind }, env)).toBeNull();
});

it('draws ⋯ off for an act without an exact id instead of a menu of its moment', () => {
  const { env } = momentEnv();
  const el = actControls({ ...targetAct(), id: '' }, env, {
    moment: { actor, at: 1794000000000 },
  });
  el.querySelector<HTMLElement>('.actx-more')!.click();
  expect(el.querySelector('.actx-more')!.getAttribute('aria-disabled')).toBe('true');
  expect(env.layer.querySelector('[role="menu"]')).toBeNull();
});
