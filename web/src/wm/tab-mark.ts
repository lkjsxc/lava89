// The one glyph a tab shows in a vertical tile's 44px rail: its kind's icon where there is one, else the first letter
// of its title. Tab ids are `<kind>` or `<kind>~<n>`.
import type { Author } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { type IconName, icon } from '../shared/icons.ts';
import { avatar } from '../views/avatars.ts';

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
  wallet: 'wallet',
  check: 'check',
  'follow-care': 'userPlus',
};

const PERSONAL = new Set(['their-home', 'profile', 'following', 'followers']);

export function tabMark(view: string, title: string, person?: Author): HTMLElement {
  const kind = view.split('~')[0] ?? view;
  if (person && PERSONAL.has(kind))
    return h('i', { class: 'tmark', 'aria-hidden': 'true' }, avatar(person, 'av sm'));
  const name = ICONS[kind];
  return h(
    'i',
    { class: 'tmark', 'aria-hidden': 'true' },
    name ? icon(name) : (Array.from(title.trim())[0] ?? ''),
  );
}
