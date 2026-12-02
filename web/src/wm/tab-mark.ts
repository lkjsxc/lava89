// The one glyph a tab shows in a vertical tile's 44px rail: its kind's icon where there is one, else the first letter
// of its title (an <i>, so `.tab > span` stays the title). Tab ids are `<kind>` or `<kind>~<n>`.
import { h } from '../shared/h.ts';
import { type IconName, icon } from '../shared/icons.ts';

const ICONS: Readonly<Record<string, IconName>> = {
  home: 'home',
  'their-home': 'home',
  global: 'globe',
  notifications: 'bell',
  bookmarks: 'bookmark',
  messages: 'mail',
  message: 'mail',
  search: 'search',
  hashtag: 'hash',
  compose: 'pen',
  write: 'pen',
  account: 'user',
  settings: 'sliders',
  docs: 'book',
  media: 'image',
  zap: 'zap',
  relays: 'link',
  relay: 'link',
  channels: 'reply',
  channel: 'reply',
  napplet: 'sparkle',
  napplets: 'sparkle',
};

export function tabMark(view: string, title: string): HTMLElement {
  const name = ICONS[view.split('~')[0] ?? view];
  return h(
    'i',
    { class: 'tmark', 'aria-hidden': 'true' },
    name ? icon(name) : (Array.from(title.trim())[0] ?? ''),
  );
}
