// The user guide: its parts in reading order, read by the Docs tab and the public guide page, with the text of
// `docs.guide.<id>` and `docs.guide.<id>.b`, so the two copies cannot drift apart. The settings part is not
// written by hand: it is drawn from the settings schema with each setting's own label, description and default,
// so a new setting appears in the guide the moment it appears in Settings (tests/guide.test.ts holds this).
import { t } from './i18n.ts';
import { DEFAULT_SETTINGS, SETTINGS_SCHEMA, type SettingField } from './settings.ts';

export const GUIDE_PARTS = [
  'workspace',
  'newTab',
  'phone',
  'timelines',
  'timeRail',
  'notifications',
  'threadsProfiles',
  'references',
  'find',
  'hidden',
  'translation',
  'posting',
  'attachments',
  'emoji',
  'sending',
  'reactions',
  'undoWindow',
  'messages',
  'zaps',
  'wallet',
  'accounts',
  'lock',
  'sounds',
  'alerts',
  'storage',
  'offline',
  'sync',
  'settings',
  'articles',
  'channels',
  'customFeeds',
  'napplets',
  'stats',
  'report',
] as const;

const value = (f: SettingField): string => {
  const v = DEFAULT_SETTINGS[f.key];
  if (f.type === 'bool') return t(v ? 'guide.on' : 'guide.off');
  if (f.type === 'enum') return t(`opt.${String(v)}` as Parameters<typeof t>[0]);
  return String(v);
};

/** Every setting under its group, in the order Settings shows them: "Title: what it does (default: X)". */
export function settingsReference(): string {
  const groups = new Map<string, string[]>();
  for (const f of SETTINGS_SCHEMA) {
    const label = t(`set.${f.key}` as Parameters<typeof t>[0]);
    const cut = label.indexOf(': ');
    const group = cut > 0 ? label.slice(0, cut) : label;
    const title = cut > 0 ? label.slice(cut + 2) : label;
    const line = t('guide.setting', {
      title,
      what: t(`set.${f.key}.d` as Parameters<typeof t>[0]),
      value: value(f),
    });
    groups.set(group, [...(groups.get(group) ?? []), `- ${line}`]);
  }
  return [
    t('guide.settings.intro'),
    ...[...groups].map(([g, lines]) => `## ${g}\n${lines.join('\n')}`),
  ].join('\n\n');
}
