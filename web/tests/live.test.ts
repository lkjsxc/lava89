import { describe, expect, it, vi } from 'vitest';
import { liveRows, liveSay } from '../src/engine/mock/live.ts';
import { createWorld } from '../src/engine/mock/world.ts';
import type { LiveRow, Row } from '../src/engine/protocol.ts';
import { setLang } from '../src/shared/i18n.ts';
import { createSignal } from '../src/shared/signal.ts';
import { liveLines } from '../src/views/live.ts';
import { mountLiveDesk } from '../src/views/live-desk.ts';
import { liveFacts, liveHost } from '../src/views/live-parts.ts';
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
  hostProof: 'publisher',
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
    expect(playable(stream({ streaming: 'https://cdn.example/a.m3u8' }))).toBe(
      'https://cdn.example/a.m3u8',
    );
    expect(
      playable(stream({ state: 'ended', streaming: 'https://cdn.example/a.m3u8' })),
    ).toBeUndefined();
    expect(playable(stream({ state: 'ended', recording: 'https://cdn.example/r.mp4' }))).toBe(
      'https://cdn.example/r.mp4',
    );
    expect(isHls('https://cdn.example/live/index.m3u8?token=1')).toBe(true);
    expect(isHls('https://cdn.example/live.mp4')).toBe(false);
  });

  it('says why it cannot play, and fails in words with a way out', () => {
    setLang('en');
    const { env: e } = env();
    const hls = createLivePlayer(e, stream({ streaming: 'https://cdn.example/a.m3u8' }));
    const say = (p: { el: HTMLElement }) => p.el.querySelector('.lover')?.textContent ?? '';
    // happy-dom plays no HLS natively, as Firefox and most desktop browsers.
    expect(say(hls)).toContain('cannot play HLS streams inside lava89');
    expect(say(hls)).toContain('Open elsewhere');
    expect(hls.el.querySelector('video')).toBeNull();
    hls.dispose();

    const mp4 = createLivePlayer(e, stream({ streaming: 'https://cdn.example/a.mp4' }));
    expect(mp4.el.querySelector('video')).toBeNull();
    mp4.el.querySelector<HTMLButtonElement>('.lplay')?.click();
    const video = mp4.el.querySelector('video');
    expect(video?.getAttribute('src')).toBe('https://cdn.example/a.mp4');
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

describe('stream playback admission', () => {
  it('hands a media element only public https addresses', () => {
    for (const bad of [
      'https://127.0.0.1/a.m3u8',
      'https://10.0.0.8/a.m3u8',
      'https://2130706433/a.m3u8',
      'https://[::1]/a.m3u8',
      'https://[fe80::1]/a.m3u8',
      'https://media.local/a.m3u8',
      'https://localhost/a.m3u8',
      'https://user:pw@cdn.example/a.m3u8',
      'http://cdn.example/a.mp4',
      'javascript:alert(1)',
    ])
      expect(playable(stream({ streaming: bad })), bad).toBeUndefined();
    expect(playable(stream({ streaming: 'https://cdn.example/a.mp4' }))).toBe(
      'https://cdn.example/a.mp4',
    );
  });

  it('says a local address is not opened, and never builds a video for it', () => {
    setLang('en');
    const { env: e } = env();
    const p = createLivePlayer(e, stream({ streaming: 'https://192.168.1.9/live.mp4' }));
    expect(p.el.querySelector('.lover')?.textContent).toContain('not a public web address');
    expect(p.el.querySelector('.lplay')).toBeNull();
    expect(p.el.querySelector('video')).toBeNull();
    p.dispose();
  });
});

describe('stream host', () => {
  it('draws a named host as the publisher’s claim and names the publisher', () => {
    setLang('en');
    const { env: e } = env();
    const publisher = person('Station', 'f');
    const line = liveHost(stream({ hostProof: 'claimed', publisher }), e);
    expect(line.querySelector('.name')?.getAttribute('title')).toContain('not confirmed it');
    expect(line.querySelector('.lvia')?.textContent).toBe('published by Station');
    const proven = liveHost(stream({ hostProof: 'proven', publisher }), e);
    expect(proven.querySelector('.name')?.getAttribute('title')).toContain('own signature');
    const own = liveHost(stream(), e);
    expect(own.querySelector('.lvia')).toBeNull();
    expect(own.querySelector('.name')?.getAttribute('title')).not.toContain('signature');
    setLang('ja');
    expect(
      liveHost(stream({ hostProof: 'claimed', publisher }), e).querySelector('.lvia')?.textContent,
    ).toBe('Stationが公開');
    setLang('en');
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
    desk.seat(undefined, stream({ streaming: 'https://cdn.example/a.mp4' }));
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

describe('stream desk lifetime', () => {
  it('retires the stage and chat when the engine stops sending the stream', () => {
    setLang('en');
    const signer = env('local');
    const slot = document.createElement('div');
    const desk = mountLiveDesk({ env: signer.env, slot });
    desk.status({ phase: 'live' } as never);
    desk.seat(undefined, stream({ streaming: 'https://cdn.example/a.mp4' }));
    expect(slot.querySelector('textarea')).not.toBeNull();
    // The account mutes the host (or the stream is deleted): the head no longer comes.
    desk.seat(undefined, undefined);
    expect(slot.querySelector('textarea')).toBeNull();
    expect(slot.querySelector('.lstage')).toBeNull();
    expect(slot.textContent).toContain('no longer shown');
    desk.status({ phase: 'live' } as never);
    expect(slot.textContent).toContain('no longer shown');
    // It comes back as a fresh stage when the engine sends it again.
    desk.seat(undefined, stream());
    expect(slot.querySelector('textarea')).not.toBeNull();
    desk.dispose();
  });

  it('keeps a typed line with its account and sends only as that account', async () => {
    setLang('en');
    const signer = env('local');
    let me = person('Me', 'a').pubkey;
    const engine = signer.env.engine as unknown as { me: () => string };
    engine.me = () => me;
    const slot = document.createElement('div');
    const desk = mountLiveDesk({ env: signer.env, slot });
    desk.seat(undefined, stream());
    const field = (): HTMLTextAreaElement => {
      const f = slot.querySelector('textarea');
      if (!f) throw new Error('no chat field');
      return f;
    };
    field().value = 'from A';
    field().dispatchEvent(new Event('input'));
    // Same kind of signer, another account: a fresh field, and A's line is not sent as B.
    const bee = person('Bee', 'b');
    me = bee.pubkey;
    const accounts = signer.env.engine.accounts as unknown as {
      set(v: unknown): void;
      get(): { accounts: readonly unknown[] };
    };
    const both = [
      ...accounts.get().accounts,
      { author: bee, signer: 'local', encrypted: false, locked: false },
    ];
    accounts.set({ active: me, accounts: both });
    expect(field().value).toBe('');
    field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(signer.act).not.toHaveBeenCalled();
    field().value = 'from B';
    field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await vi.waitFor(() => expect(signer.act).toHaveBeenCalledTimes(1));
    expect(signer.act).toHaveBeenCalledWith(expect.objectContaining({ as: me }));
    // Back to A: its own line returns.
    me = person('Me', 'a').pubkey;
    accounts.set({ active: me, accounts: both });
    expect(field().value).toBe('from A');
    desk.dispose();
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
