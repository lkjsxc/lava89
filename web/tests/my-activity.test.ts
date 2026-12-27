import { afterEach, expect, it } from 'vitest';
import type { Engine } from '../src/engine/client-api.ts';
import {
  localActivity,
  recordActivity,
  recordSuccessfulAction,
} from '../src/engine/my-activity-local.ts';
import { createSignal } from '../src/shared/signal.ts';
import { matchesActivity, projectActivity } from '../src/views/my-activity-model.ts';
import { type Choice, launcherOrder, ownChoices } from '../src/wm/launcher.ts';
import { actor, note, other } from './acts-fixture.ts';

afterEach(() => localStorage.clear());
const ok = { t: 'result' as const, req: '1', ok: true };
it('offers the active account and nothing signed out', () => {
  const accounts = createSignal({
    accounts: [
      { author: actor, signer: 'local' },
      { author: other, signer: 'local' },
    ],
    active: actor.pubkey,
  });
  const engine = { accounts } as unknown as Engine;
  expect(ownChoices(engine).map((c) => c.kind)).toEqual(['profile', 'my-activity']);
  expect(ownChoices(engine)[0]?.face).toEqual(actor);
  accounts.set({ ...accounts.get(), active: other.pubkey });
  expect(ownChoices(engine)[0]?.state).toEqual({ pubkey: other.pubkey });
  accounts.set({ ...accounts.get(), active: '' });
  expect(ownChoices(engine)).toEqual([]);
});
it('leads New tab with the everyday views and files own and napplet cards with their kin', () => {
  const c = (kind: string): Choice => ({ kind, title: kind, hint: '', search: kind });
  const views = ['home', 'global', 'bookmarks', 'messages', 'articles', 'post'].map(c);
  const order = launcherOrder(views, [c('profile'), c('my-activity')], [c('napplets')]);
  expect(order.map((x) => x.kind)).toEqual([
    'home',
    'global',
    'bookmarks',
    'profile',
    'my-activity',
    'messages',
    'articles',
    'napplets',
    'post',
  ]);
  expect(launcherOrder([c('home')], [c('profile')], [c('napplets')]).map((x) => x.kind)).toEqual([
    'home',
    'profile',
    'napplets',
  ]);
});
it('records only confirmed, account-scoped actions without private contents', () => {
  recordSuccessfulAction(
    {
      a: 'mute',
      as: actor.pubkey,
      on: true,
      visibility: 'private',
      target: { k: 'word', word: 'secret text' },
    },
    ok,
  );
  recordSuccessfulAction({ a: 'dm.send', as: actor.pubkey, draft: {} } as never, ok);
  recordSuccessfulAction(
    { a: 'follow', as: actor.pubkey, pubkey: other.pubkey, on: true },
    { ...ok, ok: false },
  );
  expect(localActivity(actor.pubkey).map((r) => r.verb)).toEqual(['privateMute']);
  expect(JSON.stringify(localActivity(actor.pubkey))).not.toContain('secret');
  expect(localActivity(other.pubkey)).toEqual([]);
  recordSuccessfulAction({ a: 'follow', as: actor.pubkey, pubkey: other.pubkey, on: true }, ok);
  expect(localActivity(actor.pubkey)[0]).toMatchObject({ verb: 'follow', pubkey: other.pubkey });
  recordSuccessfulAction({ a: 'account.remove', pubkey: actor.pubkey }, ok);
  expect(localActivity(actor.pubkey)).toEqual([]);
});
it('orders own events and records, excludes DMs and hidden text, and filters', () => {
  const post = { ...note(), author: actor, eventKind: 1, at: 1000 };
  const remote = [
    post,
    { ...post, id: 'e'.repeat(64), eventKind: 4 },
    { ...post, author: other },
    { ...post, id: 'f'.repeat(64), cw: 'warning', at: 2000 },
    { ...post, eventKind: 6, id: 'd'.repeat(64), at: 3000 },
  ];
  recordActivity(actor.pubkey, { verb: 'privateMute', at: 4000 });
  const items = projectActivity(remote, actor.pubkey, localActivity(actor.pubkey));
  expect(items.map((r) => r.verb)).toEqual(['privateMute', 'repost', 'post', 'post']);
  expect(items[1]?.snippet).toBeUndefined();
  expect(items[2]?.snippet).toBeUndefined();
  expect(items[3]?.snippet).toBe('The terminal note.');
  expect(items.filter((r) => matchesActivity(r, 'follows'))).toHaveLength(1);
});
it('calls a comment a reply, also when what it answers is not here', () => {
  const comment = { ...note(), author: actor, eventKind: 1111, replyTo: undefined };
  expect(projectActivity([comment], actor.pubkey, [])[0]?.verb).toBe('reply');
});
