import { both, t } from '../shared/i18n.ts';
import { CUSTOM_SINCE } from '../views/custom-feed-catalog.ts';
import { describeFeed } from '../views/custom-feed-form.ts';
import { type CustomTab, customTabs, visiblePublishedTabs } from '../views/custom-feed-store.ts';
import { serves } from '../views/registry.ts';
import type { Choice } from './launcher.ts';

export function customTabChoices(published: readonly CustomTab[] = []): Choice[] {
  if (!serves(CUSTOM_SINCE)) return [];
  return [
    ...[...customTabs(), ...visiblePublishedTabs(published)].map(
      (tab): Choice => ({
        kind: 'custom',
        section: 'custom',
        title: tab.title,
        hint: describeFeed(tab.customFeed),
        search: tab.title.toLowerCase(),
        state: tab,
      }),
    ),
    {
      kind: 'custom',
      section: 'custom',
      title: t('custom.make'),
      hint: '',
      search: both('custom.make').toLowerCase(),
      state: { editing: true },
    },
  ];
}
