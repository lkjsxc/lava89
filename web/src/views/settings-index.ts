// What Settings lists, for the New tab page and tab search: each entry's id (Settings opens at it), its group and
// title, and the text a search matches in both languages. It mirrors mountSettings' entries: add a new entry to both.
import { both, type Key, t } from '../shared/i18n.ts';
import { offlineTranslation } from '../shared/offline-translator.ts';
import { SETTINGS_SCHEMA } from '../shared/settings.ts';
import { searchText } from './settings-entry.ts';

export type SettingsTopic = {
  readonly at: string;
  readonly group: string;
  readonly title: string;
  readonly search: string;
};

const named = (at: string, name: Key): SettingsTopic => {
  const [group = '', title = ''] = t(name).split(': ');
  return { at, group, title, search: searchText(both(name), both(`${name}.d` as Key), at) };
};
const LISTS = ['set.relayList', 'set.accounts', 'set.mutes', 'set.servers'] as const;

export function settingsTopics(): SettingsTopic[] {
  return [
    ...SETTINGS_SCHEMA.map((f) => named(f.key, `set.${f.key}` as Key)),
    named('soundPreview', 'set.soundPreview'),
    named('resetLayout', 'set.resetLayout'),
    named('resetLayouts', 'set.resetLayouts'),
    named('relaySync', 'set.relaySync'),
    ...LISTS.map((name) => named(name, name)),
    named('dmRelays', 'set.dmRelays'),
    named('emoji', 'set.emoji'),
    named('about', 'set.about'),
    // Only browsers that can run the downloadable translator keep models (settings-translation.ts).
    ...(offlineTranslation.enabled() ? [named('translation', 'set.translation')] : []),
    {
      at: 'push',
      group: t('view.notifications'),
      title: t('push.title'),
      search: searchText(both('view.notifications'), both('push.title'), 'push'),
    },
  ];
}
