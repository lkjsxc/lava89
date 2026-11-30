import { afterEach, expect, it } from 'vitest';
import { setLang } from '../src/shared/i18n.ts';
import { SETTINGS_SCHEMA } from '../src/shared/settings.ts';
import { settingsTopics } from '../src/views/settings-index.ts';
import { CHOICES } from '../src/wm/choices.ts';

afterEach(() => setLang('en'));

it('names every Settings entry once, with a group and a title', () => {
  setLang('en');
  const topics = settingsTopics();
  const ids = topics.map((s) => s.at);
  expect(new Set(ids).size).toBe(ids.length);
  for (const f of SETTINGS_SCHEMA) expect(ids).toContain(f.key);
  for (const id of ['set.relayList', 'dmRelays', 'push', 'emoji', 'resetLayouts'])
    expect(ids).toContain(id);
  for (const s of topics) {
    expect(s.group).not.toBe('');
    expect(s.title).not.toBe('');
  }
});

it('typed text offers the Settings entries it names, opening Settings at that entry', () => {
  setLang('en');
  const theme = CHOICES.typed('theme').find((c) => c.kind === 'settings');
  expect(theme).toMatchObject({ kind: 'settings', state: { at: 'theme', search: '' } });
  expect(theme?.hint.startsWith('Settings · ')).toBe(true);
  // The other language's words find the same entry.
  const ja = CHOICES.typed('テーマ').find((c) => c.kind === 'settings');
  expect(ja?.state).toEqual({ at: 'theme', search: '' });
  expect(
    CHOICES.typed('push').some(
      (c) => c.kind === 'settings' && c.title === 'Push notifications on this device',
    ),
  ).toBe(true);
  expect(CHOICES.typed('zzqx-nothing').some((c) => c.kind === 'settings')).toBe(false);
});
