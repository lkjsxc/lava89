import { afterEach, expect, it } from 'vitest';
import type { NotificationRow, Query, Quote } from '../src/engine/protocol.ts';
import {
  heldPublicReferences,
  invalidatePublicRow,
} from '../src/engine/public-snapshot-reconcile.ts';
import { setLang, t } from '../src/shared/i18n.ts';
import { renderNotification } from '../src/views/notification.ts';
import { actor, note, notification, reader, setup } from './acts-fixture.ts';
import { harness } from './public-snapshots-support.ts';

const original: Quote = {
  state: 'ok',
  id: '1'.repeat(64),
  at: 1794000000000,
  author: actor,
  segments: [{ k: 'text', text: 'Original post' }],
  media: [],
};
function row(
  quote: Quote,
  excerpt = 'Comment',
  type: NotificationRow['type'] = 'reaction',
): NotificationRow {
  const n = note();
  return {
    ...notification(),
    type,
    source: undefined,
    target: { id: n.id, excerpt, media: 0, quote },
  };
}
afterEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
  setLang('en');
});
for (const type of ['reaction', 'repost', 'zap'] as const) {
  it(`renders the ${type} target quote once and opens each event separately`, () => {
    const { env, open } = setup();
    const data = row(original, 'Comment', type);
    const el = renderNotification(data, env);
    document.body.append(el);
    expect(el.querySelector('.excerpt')?.textContent).toBe('Comment');
    expect(el.querySelectorAll('.quote')).toHaveLength(1);
    expect(el.querySelector('.quote .qtext')?.textContent).toBe('Original post');
    el.querySelector<HTMLButtonElement>('.excerpt')?.click();
    el.querySelector<HTMLElement>('.quote')?.click();
    expect(open.mock.calls).toEqual([
      ['thread', { id: data.target?.id }, expect.any(Object)],
      ['thread', { id: original.id, title: actor.name }, expect.any(Object)],
    ]);
  });
}
it('keeps the full source note instead of duplicating the target excerpt', () => {
  const { env } = setup();
  const n = note();
  const data = row(original);
  const el = renderNotification(
    {
      ...data,
      source: { ...n, act: undefined, actOn: undefined, quotes: [original] },
    },
    env,
  );
  expect(el.querySelector('.nsrc .quote .qtext')?.textContent).toBe('Original post');
  expect(el.querySelectorAll('.quote')).toHaveLength(1);
  expect(el.querySelector('.excerpt')).toBeNull();
});
it('uses the translated pure-quote excerpt and existing unresolved states', () => {
  const { env } = setup();
  for (const lang of ['en', 'ja'] as const) {
    setLang(lang);
    for (const state of ['loading', 'missing', 'muted', 'error', 'deleted', 'expired'] as const) {
      const el = renderNotification(row({ id: original.id, state }, ''), env);
      expect(el.querySelector('.excerpt')?.textContent).toBe(t('notif.target.quote'));
      expect(el.querySelector('.quote')?.textContent).toBe(t(`quote.${state}`));
    }
  }
});
it('uses the warning, cut and cycle treatment without another quote card', () => {
  const { env } = setup();
  const data = row({ ...original, cw: 'Warning', nextId: '2'.repeat(64) });
  const el = renderNotification(data, env);
  document.body.append(el);
  expect(el.querySelector('.qtext')).toBeNull();
  el.querySelector<HTMLButtonElement>('.quote .cw')?.click();
  expect(el.querySelector('.qtext')?.textContent).toBe('Original post');
  expect(el.querySelector('.cline.c-cut')?.textContent?.trim()).toBe('…');
  expect(el.querySelectorAll('.quote')).toHaveLength(1);
  const cycle = renderNotification(row({ ...original, nextId: original.id }), env);
  expect(cycle.querySelector('.cline.c-cycle')).not.toBeNull();
});
it('holds the target quote identity and strips its body on cache invalidation', () => {
  const data = row(original);
  expect(heldPublicReferences([data])[0]?.quotes).toContainEqual({ id: original.id });
  const next = invalidatePublicRow(data, {
    keys: new Set(),
    profiles: new Set(),
    quotes: new Set([original.id]),
  });
  expect(next.kind === 'notification' && next.target?.quote).toEqual({
    id: original.id,
    state: 'deleted',
  });
  const removed = invalidatePublicRow(data, {
    keys: new Set(),
    profiles: new Set(),
    quotes: new Set([data.target!.id]),
  });
  expect(removed.kind === 'notification' && removed.target?.quote).toBeUndefined();
});

it('replays the ordinary act quote after a scoped visit to the same notifications query', async () => {
  const query: Query = { source: 'notifications', account: reader.pubkey };
  const saved = row(original);
  const scopedRow = row({ id: original.id, state: 'loading' });
  const ordinary = harness();
  const scoped = harness();
  const reload = harness();
  try {
    ordinary.open(query);
    ordinary.emit({ t: 'cache.policy', sub: 'one', allow: true });
    ordinary.emit({ t: 'rows', sub: 'one', rows: [saved], atTop: true, atBottom: true });
    ordinary.transport.close();

    scoped.transport.post({ t: 'open', sub: 'one', query });
    scoped.transport.post({
      t: 'window',
      sub: 'one',
      anchor: { at: saved.at },
      before: 0,
      after: 5,
    });
    scoped.emit({ t: 'cache.policy', sub: 'one', allow: true });
    scoped.emit({ t: 'rows', sub: 'one', rows: [scopedRow], atTop: false, atBottom: true });
    expect(scoped.messages.at(-1)).toMatchObject({ t: 'rows', rows: [scopedRow] });
    scoped.transport.close();

    reload.open(query);
    await Promise.resolve();
    expect(reload.messages.at(-1)).toMatchObject({ t: 'rows', rows: [saved] });
  } finally {
    ordinary.transport.close();
    scoped.transport.close();
    reload.transport.close();
  }
});
