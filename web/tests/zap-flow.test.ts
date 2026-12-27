import { describe, expect, it } from 'vitest';
import { createWorld } from '../src/engine/mock/world.ts';
import { zapFlow, zapFlowEvidence } from '../src/engine/mock/zap-flow.ts';
import type { Row, ZapFlowRow } from '../src/engine/protocol.ts';
import { setLang } from '../src/shared/i18n.ts';
import { mountZapFlowHead, zapBoard, zapTotal } from '../src/views/zap-flow.ts';
import { renderZapFlow } from '../src/views/zap-flow-row.ts';
import { other, person, setup } from './acts-fixture.ts';

const zap = (over: Partial<ZapFlowRow> = {}): ZapFlowRow => ({
  kind: 'zap',
  key: 'z1',
  at: 1794000000000,
  amountMsat: '21000',
  sender: person('Alice', 'b'),
  recipient: other,
  ...over,
});

describe('Zaps tab', () => {
  it('sums exact millisatoshis of zap rows only, rounding down once', () => {
    setLang('en');
    const rows: Row[] = [
      zap({ amountMsat: '1500' }),
      zap({ key: 'z2', amountMsat: '1500' }),
      zap({ key: 'z3', amountMsat: '9007199254740993000' }),
    ];
    expect(zapTotal(rows)).toEqual({ count: 3, sats: '9,007,199,254,740,996' });
    expect(zapTotal([])).toEqual({ count: 0, sats: '0' });
  });

  it('ranks recipients of the listed zaps by sats, then zaps, then the newest', () => {
    const carol = person('Carol', 'd');
    const dave = person('Dave', 'e');
    const rows: Row[] = [
      zap({ key: 'z1', at: 5, amountMsat: '3000', recipient: carol }),
      zap({ key: 'z2', at: 4, amountMsat: '9000000000000000001000' }),
      zap({ key: 'z3', at: 3, amountMsat: '1000', recipient: carol }),
      zap({ key: 'z4', at: 2, amountMsat: '4000', recipient: dave }),
      zap({ key: 'z5', at: 1, amountMsat: '2000', recipient: { ...dave, name: 'Old Dave' } }),
    ];
    const board = zapBoard(rows);
    expect(board.map((l) => [l.author.name, l.msat, l.count])).toEqual([
      ['Bob', 9000000000000000001000n, 1],
      ['Dave', 6000n, 2],
      ['Carol', 4000n, 2],
    ]);
    // Equal sats: more zaps first, then the one zapped most recently.
    const tie = zapBoard([
      zap({ key: 'a', at: 9, amountMsat: '2000', recipient: carol }),
      zap({ key: 'b', at: 8, amountMsat: '1000', recipient: dave }),
      zap({ key: 'c', at: 7, amountMsat: '1000', recipient: dave }),
      zap({ key: 'd', at: 6, amountMsat: '2000' }),
    ]);
    expect(tie.map((l) => l.author.name)).toEqual(['Dave', 'Carol', 'Bob']);
    expect(zapBoard(rows, 1)).toHaveLength(1);
    expect(zapBoard([])).toEqual([]);
  });

  it('shows the most zapped people in the head and opens a profile from them', () => {
    setLang('en');
    const { env, open } = setup();
    const slot = document.createElement('div');
    const head = mountZapFlowHead({ env, state: {}, save: () => {}, reopen: () => {}, slot });
    const board = slot.querySelector<HTMLElement>('.zflow-board');
    expect(board?.hidden).toBe(true);
    head.seat(undefined, undefined, [
      zap(),
      zap({ key: 'z2', amountMsat: '50000', recipient: person('Carol', 'd') }),
    ]);
    expect(board?.hidden).toBe(false);
    expect(board?.querySelector('.zflow-board-label')?.textContent).toBe('Most zapped');
    const leaders = [...(board?.querySelectorAll<HTMLButtonElement>('.zflow-leader') ?? [])];
    expect(leaders.map((b) => b.querySelector('.zflow-leader-name')?.textContent)).toEqual([
      'Carol',
      'Bob',
    ]);
    expect(leaders[0]?.querySelector('.zflow-leader-sats')?.textContent).toBe('50');
    expect(leaders[0]?.title).toBe('Carol: 1 zaps · 50 sats');
    const first = leaders[0];
    head.seat(undefined, undefined, [
      zap(),
      zap({ key: 'z2', amountMsat: '50000', recipient: person('Carol', 'd') }),
    ]);
    expect(board?.querySelector('.zflow-leader')).toBe(first);
    first?.click();
    expect(open).toHaveBeenCalledWith(
      'profile',
      expect.objectContaining({ title: 'Carol' }),
      expect.anything(),
    );
    head.dispose();
  });

  it('draws amount, sender, recipient, comment and what was zapped', () => {
    setLang('en');
    const { env, open } = setup();
    const el = renderZapFlow(
      zap({
        comment: 'great post',
        eventContext: [{ id: 'd'.repeat(64), relation: 'zap', state: 'missing' }],
      }),
      env,
    );
    expect(el.querySelector('.zflow-amount b')?.textContent).toBe('21');
    expect(el.querySelector('.zflow-amount.large')).toBeNull();
    expect([...el.querySelectorAll('.zflow-person .name')].map((n) => n.textContent)).toEqual([
      'Alice',
      'Bob',
    ]);
    expect(el.querySelector('.zflow-comment')?.textContent).toBe('great post');
    // The one line every view uses for a post that is not here, with its way to open it.
    expect(el.querySelector('.cline.c-missing')?.textContent).toContain('Not found.');
    el.querySelector<HTMLButtonElement>('.cline .lnk')?.click();
    expect(open).toHaveBeenCalledWith('thread', { id: 'd'.repeat(64) }, expect.anything());
  });

  it('marks a zap nobody vouches for and keeps it out of the total and the ranking', () => {
    setLang('en');
    const { env } = setup();
    const doubtful = zap({ key: 'z2', amountMsat: '50000000', unverified: true });
    const el = renderZapFlow(doubtful, env);
    expect(el.querySelector('.zflow-amount')?.textContent).toBe('50,000satsUnverified');
    expect(el.querySelector('.zflow-amount.large')).toBeNull();
    expect(el.querySelector('.actx')).toBeNull();
    expect(zapTotal([zap(), doubtful])).toEqual({ count: 1, sats: '21' });
    expect(zapBoard([doubtful])).toEqual([]);
  });

  it('names nobody for an anonymous zap and marks large ones', () => {
    setLang('en');
    const { env } = setup();
    const el = renderZapFlow(
      zap({ sender: undefined, anonymous: 'anonymous', amountMsat: '10000000' }),
      env,
    );
    expect(el.querySelector('.zflow-anon')?.textContent).toBe('Anonymous');
    expect(el.querySelectorAll('.zflow-person .name')).toHaveLength(1);
    expect(el.querySelector('.zflow-amount.large')).not.toBeNull();
    expect(el.querySelector('.cline')?.textContent).toBe('For the profile');
  });

  it('offers only Everyone to a visitor and shows the listed total', () => {
    setLang('en');
    const { env } = setup();
    const slot = document.createElement('div');
    const state: { show?: string } = { show: 'me' };
    const head = mountZapFlowHead({ env, state, save: () => {}, reopen: () => {}, slot });
    expect(head.query()).toEqual({ show: 'global' });
    const visible = [...slot.querySelectorAll<HTMLButtonElement>('.pkind')].filter(
      (b) => !b.hidden,
    );
    expect(visible.map((b) => b.textContent)).toEqual(['Everyone']);
    head.seat(undefined, undefined, [zap(), zap({ key: 'z2', amountMsat: '2000' })]);
    expect(slot.querySelector('.zflow-total')?.textContent).toBe('2 zaps · 23 sats');
    expect(slot.querySelector('.zflow-basis')?.textContent).toContain('not proof of payment');
    const left = slot.querySelector<HTMLElement>('.zflow-unconfirmed');
    expect(left?.hidden).toBe(true);
    head.status?.({
      phase: 'live',
      relaysAsked: 1,
      relaysAnswered: 1,
      zapEvidence: { phase: 'ready', unverified: 1234 },
    });
    expect(left?.hidden).toBe(false);
    expect(left?.textContent).toBe('Unconfirmed among the latest receipts: 1,234');
    head.status?.({
      phase: 'live',
      relaysAsked: 1,
      relaysAnswered: 1,
      zapEvidence: { phase: 'ready', unverified: 0 },
    });
    expect(left?.hidden).toBe(true);
    head.dispose();
    expect(slot.children).toHaveLength(0);
  });

  it('mock scopes keep only zaps involving the reader or their follows', () => {
    const w = createWorld(1794000000000);
    const all = zapFlow(w, { source: 'zaps' }, '');
    const me = all[1]?.recipient.pubkey ?? '';
    const mine = zapFlow(w, { source: 'zaps', show: 'me' }, me);
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((r) => r.recipient.pubkey === me || r.sender?.pubkey === me)).toBe(true);
    expect(zapFlow(w, { source: 'zaps', show: 'following' }, '')).toEqual([]);
  });

  it('mock lists confirmed zaps only and counts the rest as left out', () => {
    const w = createWorld(1794000000000);
    const listed = zapFlow(w, { source: 'zaps' }, '');
    const left = zapFlowEvidence({ source: 'zaps' }).unverified;
    expect(listed.length).toBeGreaterThan(0);
    expect(left).toBeGreaterThan(0);
    expect(listed.every((r) => !('confirmed' in r))).toBe(true);
    // The ranking only ever sees listed rows.
    const names = zapBoard(listed, 99).map((l) => l.author.pubkey);
    expect(names.every((p) => listed.some((r) => r.recipient.pubkey === p))).toBe(true);
  });
});
