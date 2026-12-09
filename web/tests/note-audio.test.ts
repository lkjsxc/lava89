import { afterEach, expect, it, vi } from 'vitest';
import { noteRow } from '../src/engine/mock/rows.ts';
import { createWorld } from '../src/engine/mock/world.ts';
import { readNoteState, writeNoteState } from '../src/shared/note-state.ts';
import { createSettings } from '../src/shared/settings.ts';
import { createSignal } from '../src/shared/signal.ts';
import { kv } from '../src/shared/storage.ts';
import { createRowList } from '../src/views/feed-draw.ts';
import { disposeNoteAudio, keepNoteAudio } from '../src/views/note-audio.ts';
import type { ViewEnv } from '../src/views/registry.ts';

afterEach(() => {
  localStorage.clear();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});
it('keeps native audio through metadata/settings redraws, then restores seek and device preferences', () => {
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  const world = createWorld(Date.now());
  if (!world.notes[0]) throw new Error('fixture');
  const row = {
    ...noteRow(world, world.notes[0], { me: '' }),
    media: [{ type: 'audio' as const, url: 'https://example.test/sound.mp3' }],
  };
  const env = {
    instance: 'audio-state',
    settings: createSettings(),
    engine: { accounts: createSignal({ accounts: [] }) },
  } as unknown as ViewEnv;
  const list = document.createElement('div');
  document.body.append(list);
  const rows = createRowList(list, env, false);
  rows.draw([row]);
  const audio = list.querySelector('audio');
  if (!audio) throw new Error('audio');
  Object.defineProperties(audio, { readyState: { value: 1 }, duration: { value: 120 } });
  audio.currentTime = 48;
  audio.volume = 0.4;
  audio.muted = true;
  audio.playbackRate = 1.5;
  audio.dispatchEvent(new Event('seeked'));
  audio.dispatchEvent(new Event('volumechange'));
  expect(readNoteState(env.instance, row.id).audio?.['0']).toBe(48);
  const patched = {
    ...row,
    previews: [
      {
        source: 'https://example.test/story',
        url: 'https://example.test/story',
        title: 'Late title',
        kind: 'page' as const,
      },
    ],
  };
  rows.draw([patched]);
  expect(list.querySelector('audio')).toBe(audio);
  rows.clear();
  rows.draw([patched]);
  expect(list.querySelector('audio')).toBe(audio);
  rows.draw([]);
  rows.draw([row]);
  const restored = list.querySelector('audio');
  if (!restored) throw new Error('restored audio');
  Object.defineProperties(restored, { readyState: { value: 1 }, duration: { value: 120 } });
  restored.dispatchEvent(new Event('loadedmetadata'));
  expect(restored).not.toBe(audio);
  expect(restored.currentTime).toBe(48);
  expect(restored.volume).toBe(0.4);
  expect(restored.muted).toBe(true);
  expect(restored.playbackRate).toBe(1.5);
  expect(kv.get('volume')).toMatchObject({ volume: 0.4, muted: true, rate: 1.5 });
  rows.dispose();
});

function audioFixture() {
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  const env = { instance: 'audio-save' } as ViewEnv;
  const id = 'note';
  const key = '0';
  writeNoteState(env.instance, id, { audio: { [key]: 48 } });
  const root = document.createElement('div');
  root.className = 'media';
  const audio = document.createElement('audio');
  root.append(audio);
  keepNoteAudio(audio, env, id, key);
  const state = (readyState: number, ended = false, seeking = false) =>
    Object.defineProperties(audio, {
      readyState: { value: readyState, configurable: true },
      ended: { value: ended, configurable: true },
      seeking: { value: seeking, configurable: true },
      duration: { value: 120, configurable: true },
    });
  const position = () => readNoteState(env.instance, id).audio?.[key];
  return { root, audio, state, position, env, id, key };
}

it.each(['pause', 'timeupdate', 'dispose'])(
  'does not save the initial zero before metadata restoration on %s',
  (event) => {
    const { root, audio, state, position } = audioFixture();
    state(1);
    if (event === 'dispose') disposeNoteAudio(root);
    else audio.dispatchEvent(new Event(event));
    expect(position()).toBe(48);
  },
);

it.each(['ended', 'pause', 'dispose'])('does not map the finished clip to zero on %s', (event) => {
  const { root, audio, state, position } = audioFixture();
  state(4, true);
  audio.currentTime = 120;
  if (event === 'dispose') disposeNoteAudio(root);
  else audio.dispatchEvent(new Event(event));
  expect(position()).toBe(48);
});

it('does not save an unfinished restore seek or unready player', () => {
  const { root, audio, state, position } = audioFixture();
  state(1);
  audio.dispatchEvent(new Event('loadedmetadata'));
  expect(audio.currentTime).toBe(48);
  state(1, false, true);
  audio.currentTime = 0;
  audio.dispatchEvent(new Event('pause'));
  expect(position()).toBe(48);
  state(0);
  disposeNoteAudio(root);
  expect(position()).toBe(48);
});

it('ignores an automatic restore completion after another element saved a newer seek', () => {
  const { audio, state, position, env, id, key } = audioFixture();
  state(1);
  audio.dispatchEvent(new Event('loadedmetadata'));
  expect(audio.currentTime).toBe(48);
  writeNoteState(env.instance, id, { audio: { [key]: 60 } });
  audio.dispatchEvent(new Event('seeked'));
  expect(position()).toBe(60);
});

it('saves a completed reader seek to zero, and actual playback on pause and disposal', () => {
  const { root, audio, state, position } = audioFixture();
  state(4);
  audio.dispatchEvent(new Event('loadedmetadata'));
  audio.dispatchEvent(new Event('seeked'));
  audio.currentTime = 0;
  audio.dispatchEvent(new Event('seeked'));
  expect(position()).toBe(0);
  Object.defineProperty(audio, 'played', {
    value: { length: 1, start: () => 0, end: () => audio.currentTime },
  });
  audio.currentTime = 5;
  audio.dispatchEvent(new Event('pause'));
  expect(position()).toBe(5);
  audio.currentTime = 7;
  disposeNoteAudio(root);
  expect(position()).toBe(7);
});
