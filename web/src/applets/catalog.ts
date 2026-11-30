import { installedApplets } from '../engine/applet-files.ts';
import { both, type Key, t } from '../shared/i18n.ts';
import type { Choice } from '../wm/launcher.ts';

declare const __APPLET_TAG_BOARD__: string;
declare const __APPLET_DAILY_NOTE__: string;
declare const __APPLET_CLOCK__: string;
const BUILTINS = [
  { id: 'tag-board', key: 'applet.tagBoard' },
  { id: 'daily-note', key: 'applet.dailyNote' },
  { id: 'clock', key: 'applet.clock' },
] as const satisfies readonly { id: string; key: Key }[];

export const builtinTitle = (id: string): string | undefined => {
  const applet = BUILTINS.find((entry) => entry.id === id);
  return applet && t(applet.key);
};
export function builtinUrl(id: string): string | undefined {
  if (id === 'tag-board') return new URL(__APPLET_TAG_BOARD__, import.meta.url).href;
  if (id === 'daily-note') return new URL(__APPLET_DAILY_NOTE__, import.meta.url).href;
  if (id === 'clock') return new URL(__APPLET_CLOCK__, import.meta.url).href;
}

export function builtinLabels(id: string): Record<string, string> | undefined {
  if (id === 'tag-board')
    return {
      hashtag: t('applet.tagHashtag'),
      save: t('applet.tagSave'),
      saveFailed: t('applet.tagSaveFailed'),
    };
  if (id === 'daily-note')
    return {
      count: t('applet.dailyCount'),
      partial: t('applet.dailyPartial'),
      signIn: t('applet.dailySignIn'),
      readFailed: t('applet.dailyReadFailed'),
      reading: t('applet.dailyReading'),
      placeholder: t('applet.dailyPlaceholder'),
      post: t('applet.dailyPost'),
      readOnly: t('applet.dailyReadOnly'),
      postFailed: t('applet.dailyPostFailed'),
    };
}

export const appletChoices = (): Choice[] => [
  ...BUILTINS.map(({ id, key }) => ({
    kind: 'applet',
    section: 'applets' as const,
    title: t(key),
    hint: '',
    search: `${both('applet.section')} ${both(key)}`.toLowerCase(),
    state: { id, title: t(key) },
  })),
  ...installedApplets().map(({ id, name }) => ({
    kind: 'applet',
    section: 'applets' as const,
    title: name,
    hint: '',
    search: `${both('applet.section')} ${name}`.toLowerCase(),
    state: { id, title: name },
  })),
];
