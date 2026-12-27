// What a reader can do on a zap (owner Post 418302): the controls are about the zap itself and its zapper.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorld } from '../src/engine/mock/world.ts';
import { zapFlow } from '../src/engine/mock/zap-flow.ts';
import type { ActRef, NotificationRow } from '../src/engine/protocol.ts';
import { setLang } from '../src/shared/i18n.ts';
import { actControls, actMenuItems } from '../src/views/act-controls.ts';
import { renderNote } from '../src/views/note.ts';
import { canReplyTo } from '../src/views/note-reply.ts';
import { renderNotification } from '../src/views/notification.ts';
import { renderProfileDetail } from '../src/views/profile-detail.ts';
import { renderZapFlow } from '../src/views/zap-flow-row.ts';
import { zapReceiptRow } from '../src/views/zap-receipts.ts';
import { actor, note, notification, other, reader, setup } from './acts-fixture.ts';

afterEach(() => document.body.replaceChildren());

const zap = (over: Partial<ActRef> = {}): ActRef => ({
  type: 'zap',
  id: '9'.repeat(64),
  eventKind: 9735,
  counts: { reactions: 0, reposts: 0 },
  reactions: [],
  mine: { reposted: false, own: false },
  actor,
  amountMsat: '500000',
  comment: 'great thread',
  ...over,
});

function signedIn() {
  setLang('en');
  const { env, open } = setup();
  const sent: unknown[] = [];
  Object.assign(env.engine, {
    me: () => reader.pubkey,
    accounts: {
      get: () => ({ active: reader.pubkey, accounts: [{ author: reader, signer: 'local' }] }),
      subscribe: () => () => {},
    },
    act: vi.fn(async (a: unknown) => (sent.push(a), { ok: true })),
  });
  return { env, open, sent };
}
const kinds = (el: Element): string[] =>
  [...el.querySelectorAll('.actx-btn')].map((b) => b.classList[1] ?? '');

describe('actions on a zap', () => {
  it('offers reaction, emoji, reply in the place of repost, and more', () => {
    const { env, open, sent } = signedIn();
    const el = actControls(zap(), env);
    document.body.append(el);
    expect(kinds(el)).toEqual(['actx-react', 'actx-pick', 'actx-reply', 'actx-more']);
    el.querySelector<HTMLElement>('.actx-reply')?.click();
    expect(open).toHaveBeenCalledWith('thread', { id: zap().id, title: 'Alice', reply: true });
    el.querySelector<HTMLElement>('.actx-react')?.click();
    expect(sent).toEqual([
      {
        a: 'publish',
        as: reader.pubkey,
        what: { k: 'reaction', id: zap().id, emoji: '❤️', url: undefined },
      },
    ]);
  });

  it('zaps back and mutes the zapper from the menu, never the reader', () => {
    const { env, open } = signedIn();
    const from = document.createElement('button');
    const labels = (act: ActRef) =>
      actMenuItems(act, env, undefined, from).map((i) => ('label' in i ? i.label : ''));
    expect(labels(zap())).toEqual(['Open this zap', 'Zap Alice', 'Copy link', 'Mute Alice']);
    const back = actMenuItems(zap(), env, undefined, from)[1];
    if (back && 'run' in back) back.run?.();
    expect(open.mock.calls[0]?.[0]).toBe('zap');
    expect(open.mock.calls[0]?.[1]).toMatchObject({
      target: { k: 'profile', pubkey: actor.pubkey },
    });
    const own = zap({ actor: reader, mine: { reposted: false, own: true } });
    expect(labels(own)).toEqual(['Open this zap', 'Copy link']);
  });

  it('puts them on every row that shows a zap, and none where it names nobody', () => {
    const { env } = signedIn();
    const base = { at: 1794000000000, amountMsat: '500000' };
    const news = (acts?: ActRef[]): NotificationRow => ({
      ...notification(),
      type: 'zap',
      actors: acts ? [actor] : [],
      emoji: undefined,
      sats: 500,
      acts,
    });
    const flow = { kind: 'zap', key: 'z', recipient: other, ...base } as const;
    const detail = { kind: 'profile-detail', type: 'zap', key: 'p', ...base } as const;
    const head = (row: NotificationRow) =>
      renderNotification(row, env).querySelector('.nfaces') as HTMLElement;
    for (const el of [
      head(news([zap()])),
      renderZapFlow({ ...flow, sender: actor, act: zap() }, env),
      renderProfileDetail({ ...detail, actor, act: zap() }, env),
    ])
      expect(kinds(el)).toHaveLength(4);
    for (const el of [
      head(news()),
      renderZapFlow({ ...flow, anonymous: 'anonymous' }, env),
      renderProfileDetail({ ...detail, anonymous: 'private' }, env),
    ])
      expect(kinds(el)).toEqual([]);
  });

  it('reads as the zapper’s words in its own thread, where Reply goes to the field below', () => {
    const { env } = signedIn();
    const reply = vi.fn(() => true);
    const row = {
      ...note(),
      act: undefined,
      actOn: undefined,
      eventKind: 9735,
      author: actor,
      segments: [],
      selfAct: zap(),
      thread: { role: 'focus', depth: 0 } as const,
    };
    expect(canReplyTo(row)).toBe(true);
    expect(canReplyTo({ ...row, selfAct: undefined })).toBe(false);
    const el = renderNote(row, { ...env, reply });
    document.body.append(el);
    expect(el.querySelector('.act-words')?.textContent).toBe('500 satsgreat thread');
    el.querySelector<HTMLElement>('.acts .actx-reply')?.click();
    expect(reply).toHaveBeenCalledOnce();
  });

  it('leads with Reply in its own thread, with its reactions as chips and no second way in', () => {
    const { env, sent } = signedIn();
    const star = { emoji: '⭐', count: 1, mine: true };
    const act = zap({ counts: { reactions: 1, reposts: 0 }, reactions: [star], recipient: other });
    const row = {
      ...note(),
      id: act.id,
      act: undefined,
      actOn: undefined,
      eventKind: 9735,
      author: actor,
      segments: [],
      selfAct: act,
      thread: { role: 'focus', depth: 0 } as const,
    };
    const el = renderNote(row, { ...env, reply: vi.fn(() => true) });
    document.body.append(el);
    expect(el.querySelector('.act-to bdi')?.textContent).toBe(other.name);
    const acts = el.querySelector('.acts') as HTMLElement;
    expect(kinds(acts)).toEqual(['actx-reply', 'actx-react', 'actx-pick', 'actx-more']);
    expect(acts.querySelector('.actx-react')?.textContent).not.toContain('1');
    acts.querySelector<HTMLElement>('.actx-more')?.click();
    expect(env.layer.textContent).toContain('Copy link');
    expect(env.layer.textContent).not.toContain('Open this zap');
    // The emoji picked here can be taken back.
    el.querySelector<HTMLElement>('.chips .rchip.mine, .chips .rchip.on')?.click();
    expect(sent).toMatchObject([{ what: { id: act.id, emoji: '⭐' } }]);
  });

  it('names the sender beside the controls in a profile’s sent zaps', () => {
    const { env } = signedIn();
    const row = {
      kind: 'profile-detail',
      type: 'zap',
      key: 'p',
      amountMsat: '1000',
      at: 1,
    } as const;
    const el = renderProfileDetail({ ...row, actor: other, act: zap() }, env);
    const names = [...el.querySelectorAll('.zflow-who .name')].map((n) => n.textContent);
    expect(names).toEqual([actor.name, other.name]);
    expect(el.querySelector('.zflow-comment')?.textContent).toBe('great thread');
    const received = renderProfileDetail({ ...row, actor, act: zap() }, env);
    expect(received.querySelector('.zflow-to')).toBeNull();
  });

  it('opens the zap from a line of the payment form, once, and not from the person', () => {
    const { env, open } = signedIn();
    const line = zapReceiptRow(
      {
        id: zap().id,
        createdAt: 1,
        sender: { k: 'public', pubkey: actor.pubkey },
        amountMsat: '1000',
        verification: 'provider-authorized',
        author: actor,
      },
      env,
    );
    document.body.append(line);
    line.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    line.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
    expect(open).toHaveBeenCalledTimes(1);
    expect(open.mock.calls[0]?.slice(0, 2)).toEqual(['thread', { id: zap().id, title: 'Alice' }]);
    line.querySelector<HTMLElement>('.name')?.click();
    expect(open.mock.calls.filter(([kind]) => kind === 'thread')).toHaveLength(1);
  });

  it('says a reaction was to the reader’s zap', () => {
    const { env } = signedIn();
    const row = notification();
    const el = renderNotification(
      { ...row, target: row.target && { ...row.target, act: zap({ actor: reader }) } },
      env,
    );
    expect(el.querySelector('.nwho')?.textContent).toContain('your zap');
  });

  it('gives the mock flow an exact act for named zaps only', () => {
    const rows = zapFlow(createWorld(1794000000000), { source: 'zaps' }, reader.pubkey);
    expect(rows.every((r) => Boolean(r.act) === Boolean(r.sender))).toBe(true);
    expect(new Set(rows.map((r) => r.act?.id)).size).toBe(rows.length);
  });
});
