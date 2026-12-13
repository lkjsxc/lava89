import { describe, expect, it, vi } from 'vitest';
import { liveRows, liveSay } from '../src/engine/mock/live.ts';
import { createWorld } from '../src/engine/mock/world.ts';
import type { LiveRow, Row } from '../src/engine/protocol.ts';
import { setLang } from '../src/shared/i18n.ts';
import { createSignal } from '../src/shared/signal.ts';
import { liveLines } from '../src/views/live.ts';
import { mountLiveDesk } from '../src/views/live-desk.ts';
import { liveFacts } from '../src/views/live-parts.ts';
import { createLivePlayer, isHls, playable } from '../src/views/live-player.ts';
import type { ViewEnv } from '../src/views/registry.ts';
import { other, person, setup } from './acts-fixture.ts';

const NOW = Date.now();
const stream = (over: Partial<LiveRow> = {}): LiveRow => ({
  kind: 'live',
  key: 'live:30311:x:room',
  address: `30311:${'c'.repeat(64)}:room`,
  naddr: 'naddr1room',
  title: 'Room',
  status: 'live',
  state: 'live',
  updatedAt: NOW - 60_000,
  host: other,
  people: [],
  topics: ['music', 'lofi'],
  own: false,
  ...over,
});
function env(signer?: 'local' | 'none') {
  const base = setup().env;
  const me = person('Me', 'a');
  const act = vi.fn(async () => ({ ok: true }));
  const accounts = createSignal(
    signer
      ? { active: me.pubkey, accounts: [{ author: me, signer, encrypted: false, locked: false }] }
      : { accounts: [] },
  );
  const e = {
    ...base,
    instance: `live-${signer ?? 'visitor'}-${Math.random()}`,
    visible: createSignal(true),
    menu: vi.fn(),
    engine: { ...base.engine, me: () => (signer ? me.pubkey : ''), accounts, act },
  } as unknown as ViewEnv;
  return { env: e, act };
}

describe('Live tab', () => {
  it('heads each state the engine filed and says when nothing is on air', () => {
    const rows: Row[] = [
      stream({ key: 'p', state: 'planned' }),
      stream({ key: 'q', state: 'quiet' }),
      stream({ key: 'e', state: 'ended' }),
    ];
    const lines = liveLines(rows);
    expect(lines.map((l) => (l.kind === 'head' ? `#${l.state}` : l.key))).toEqual([
      '#live',
      '#planned',
      'p',
      '#quiet',
      'q',
      '#ended',
      'e',
    ]);
    expect(lines[0]).toMatchObject({ kind: 'head', none: true });
    expect(liveLines([])).toEqual([]);
  });

  it('states facts by state: viewers, start, last update, end', () => {
    setLang('en');
    const { env: e } = env();
    const text = (r: LiveRow) => liveFacts(r, e).textContent;
    expect(text(stream({ viewers: 1200 }))).toBe('1.2k watching·#music·#lofi');
    expect(text(stream({ state: 'planned', starts: NOW + 3_600_000, topics: [] }))).toMatch(
      /^Starts /,
    );
    expect(text(stream({ state: 'quiet', topics: [] }))).toMatch(/^Last update /);
    expect(text(stream({ state: 'ended', topics: [] }))).toMatch(/^Ended /);
  });
});

describe('stream player', () => {
  it('never starts by itself and plays what a press would play', () => {
    expect(playable(stream({ streaming: 'https://s/a.m3u8' }))).toBe('https://s/a.m3u8');
    expect(playable(stream({ state: 'ended', streaming: 'https://s/a.m3u8' }))).toBeUndefined();
    expect(playable(stream({ state: 'ended', recording: 'https://s/r.mp4' }))).toBe(
      'https://s/r.mp4',
    );
    expect(isHls('https://s/live/index.m3u8?token=1')).toBe(true);
    expect(isHls('https://s/live.mp4')).toBe(false);
  });

  it('says why it cannot play, and fails in words with a way out', () => {
    setLang('en');
    const { env: e } = env();
    const hls = createLivePlayer(e, stream({ streaming: 'https://s/a.m3u8' }));
    const say = (p: { el: HTMLElement }) => p.el.querySelector('.lover')?.textContent ?? '';
    // happy-dom plays no HLS natively, as Firefox and most desktop browsers.
    expect(say(hls)).toContain('cannot play HLS streams inside lava89');
    expect(say(hls)).toContain('Open elsewhere');
    expect(hls.el.querySelector('video')).toBeNull();
    hls.dispose();

    const mp4 = createLivePlayer(e, stream({ streaming: 'https://s/a.mp4' }));
    expect(mp4.el.querySelector('video')).toBeNull();
    mp4.el.querySelector<HTMLButtonElement>('.lplay')?.click();
    const video = mp4.el.querySelector('video');
    expect(video?.getAttribute('src')).toBe('https://s/a.mp4');
    Object.defineProperty(video, 'error', { value: { code: 2 } });
    video?.dispatchEvent(new Event('error'));
    expect(say(mp4)).toContain('did not answer');
    expect(say(mp4)).toContain('Try again');
    expect(mp4.el.querySelector('video')).toBeNull();
    mp4.dispose();

    const none = createLivePlayer(e, stream({ state: 'ended' }));
    expect(say(none)).toContain('No recording was published');
    none.dispose();
  });
});

describe('stream desk', () => {
  it('offers chat only to an account that can sign, and sends kind 1311 drafts', async () => {
    setLang('en');
    const visitor = env();
    const slot = document.createElement('div');
    const desk = mountLiveDesk({ env: visitor.env, slot });
    desk.status({ phase: 'cache' } as never);
    expect(slot.textContent).toContain('Looking for this stream');
    desk.seat(undefined, stream({ streaming: 'https://s/a.mp4' }));
    expect(slot.querySelector('.lsay')?.textContent).toContain('Sign in to chat.');
    expect(slot.querySelector('textarea')).toBeNull();
    desk.dispose();

    const signer = env('local');
    const own = document.createElement('div');
    const live = mountLiveDesk({ env: signer.env, slot: own });
    live.seat(undefined, stream());
    const field = own.querySelector('textarea');
    if (!field) throw new Error('no chat field');
    field.value = '  hello  ';
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await vi.waitFor(() => expect(field.value).toBe(''));
    expect(signer.act).toHaveBeenCalledWith(
      expect.objectContaining({
        a: 'publish',
        what: { k: 'note', draft: { text: 'hello', live: stream().address } },
      }),
    );
    live.dispose();
  });
});

describe('mock live world', () => {
  it('lists every state and heads a stream with its chat, own messages first', () => {
    const w = createWorld(1794000000000);
    const all = liveRows(w, { source: 'live' }) as LiveRow[];
    expect(new Set(all.map((r) => r.state))).toEqual(
      new Set(['live', 'planned', 'quiet', 'ended']),
    );
    const first = all[0];
    if (!first) throw new Error('no stream');
    const me = person('Me', 'a');
    liveSay(first.address, 'hi there', me.pubkey, w.base);
    const rows = liveRows(w, { source: 'stream', id: first.address }) ?? [];
    expect(rows[0]?.kind).toBe('live');
    expect(rows.slice(1).every((r) => r.kind === 'live-chat')).toBe(true);
    expect(liveRows(w, { source: 'stream', id: '30311:none:x' })).toEqual([]);
  });
});
