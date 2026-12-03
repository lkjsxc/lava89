// View registry: every kind of tab a pane can show.

import type { Engine } from '../engine/client.ts';
import type { NoteRow } from '../engine/protocol.ts';
import { mountNappletHome } from '../napplets/napplet-home.ts';
import { mountNapplet } from '../napplets/napplet-view.ts';
import type { Key } from '../shared/i18n.ts';
import type { SettingsStore } from '../shared/settings.ts';
import type { Disposer, Signal } from '../shared/signal.ts';
import type { MenuItem } from '../wm/menus.ts';
import { mountAccount } from './account.ts';
import { mountActivity } from './activity.ts';
import { mountArticles } from './articles.ts';
import { CHANNELS_SINCE } from './channel-parts.ts';
import { mountChannels } from './channels.ts';
import { mountCompose } from './compose.ts';
import { CUSTOM_SINCE, mountCustomFeed } from './custom-feed.ts';
import { mountDocs } from './docs.ts';
import { mountEmojiTab } from './emoji-tab.ts';
import { mountFeed } from './feed.ts';
import { gated } from './gated.ts';
import { mountMedia } from './media.ts';
import { mountMessage } from './message.ts';
import { mountMessages } from './messages.ts';
import { mountOldMessage } from './old-message.ts';
import { mountOldMessages, OLD_MESSAGES_SINCE } from './old-messages.ts';
import { mountProfileEdit } from './profile-edit.ts';
import { mountRelay } from './relay.ts';
import { mountRelays } from './relays.ts';
import { mountSettings } from './settings.ts';
import { mountStats } from './stats.ts';
import { mountWallet } from './wallet.ts';

import { mountZapTab } from './zap-tab.ts';

export type OpenOpts = {
  readonly split?: boolean;
  readonly background?: boolean;
  /** What gets the keyboard back when the opened tab closes. */
  readonly from?: HTMLElement;
};
export type ViewEnv = {
  readonly engine: Engine;
  readonly settings: SettingsStore;
  /** The overlay layer menus open in. */
  readonly layer: HTMLElement;
  /** Unique name of this tab: the key of its saved state (`shared/view-state.ts`). */
  readonly instance: string;
  /** Renames this tab. */
  readonly setTitle: (title: string) => void;
  /** Whether the tab is in front (its element is on screen). */
  readonly visible: Pick<Signal<boolean>, 'get' | 'subscribe'>;
  /** Opens another tab in the same tile, right after this one, and focuses it (`split`: in a new tile split off to its right; nothing else ever goes to another tile). */
  readonly open: (kind: string, state?: object, opts?: OpenOpts) => void;
  /** Closes this tab. */
  readonly close: () => void;
  /** What this tab adds to its tile's "…" menu, asked each time the menu opens. */
  readonly menu: (items: () => readonly MenuItem[]) => void;
  /** Puts this workspace back to its default arrangement, with Undo (`every`: all saved layouts, without). */
  readonly resetLayouts: (every: boolean) => void;
  /** A reply pressed on a note: true when this tab answers it itself (a thread's own field). */
  readonly reply?: (row: NoteRow) => boolean;
};
export type ViewDef = {
  readonly id: string;
  readonly title: Key;
  /** One line for the New tab page. */
  readonly hint?: Key;
  /** Offered on the New tab page (a thread or a profile needs something to show first). */
  readonly launch: boolean;
  /** Extra words the New tab page's filter matches. */
  readonly aliases?: string;
  /** The protocol version the engine must speak for this view to be offered. */
  readonly since?: number;
  readonly mount: (el: HTMLElement, env: ViewEnv) => Disposer;
};

const feed = (id: string, launch = true, aliases = ''): ViewDef => ({
  id,
  title: `view.${id}` as Key,
  hint: `view.${id}.hint` as Key,
  launch,
  aliases,
  mount: (el, env) => mountFeed(el, env, id),
});

export const VIEWS: readonly ViewDef[] = [
  feed('home', true, 'timeline tl タイムライン フォロー'),
  {
    ...feed('their-home', false),
    since: 5,
    mount: gated(5, 'home.unsupported', (el, env) => mountFeed(el, env, 'their-home')),
  },
  {
    ...feed('custom', false),
    since: CUSTOM_SINCE,
    mount: gated(CUSTOM_SINCE, 'custom.unsupported', mountCustomFeed),
  },
  {
    id: 'napplet',
    title: 'napplet.section',
    hint: 'napplet.section',
    launch: false,
    since: 24,
    mount: gated(24, 'napplet.engine', mountNapplet),
  },
  {
    id: 'napplets',
    title: 'napplets.home',
    hint: 'napplets.hint',
    launch: false,
    since: 24,
    mount: gated(24, 'napplet.engine', mountNappletHome),
  },
  feed('global', true, 'public firehose 全体'),
  feed('notifications', true, 'mentions replies 返信 メンション'),
  {
    id: 'activity',
    title: 'view.activity',
    launch: true,
    aliases: 'following follows people フォロー 動き',
    mount: mountActivity,
  },
  feed('bookmarks', true, 'saved 保存'),
  {
    id: 'messages',
    title: 'view.messages',
    hint: 'view.messages.hint',
    launch: true,
    since: 6,
    mount: gated(6, 'dm.unsupported', mountMessages),
  },
  {
    id: 'message',
    title: 'dm.message',
    hint: 'view.message.hint',
    launch: false,
    since: 6,
    mount: gated(6, 'dm.unsupported', mountMessage),
  },
  {
    id: 'old-messages',
    title: 'view.old-messages',
    hint: 'view.old-messages.hint',
    launch: false,
    since: OLD_MESSAGES_SINCE,
    mount: gated(OLD_MESSAGES_SINCE, 'dm.old.unsupported', mountOldMessages),
  },
  {
    id: 'old-message',
    title: 'view.old-message',
    hint: 'view.old-message.hint',
    launch: false,
    since: OLD_MESSAGES_SINCE,
    mount: gated(OLD_MESSAGES_SINCE, 'dm.old.unsupported', mountOldMessage),
  },
  feed('search', true, 'find 探す'),
  feed('hashtag', false),
  { ...feed('relay', false), mount: mountRelay },
  feed('thread', false),
  feed('profile', false),
  { id: 'zap', title: 'act.zap', hint: 'act.zap', launch: false, mount: mountZapTab },
  {
    id: 'profile-edit',
    title: 'view.profile-edit',
    hint: 'view.profile-edit.hint',
    launch: false,
    mount: mountProfileEdit,
  },
  feed('following', false),
  feed('followers', false),
  {
    id: 'emojis',
    title: 'view.emojis',
    hint: 'view.emojis.hint',
    launch: true,
    aliases: 'emoji custom stickers sets reactions shortcode 絵文字 カスタム スタンプ リアクション',
    mount: mountEmojiTab,
  },
  {
    id: 'wallet',
    title: 'view.wallet',
    hint: 'view.wallet.hint',
    launch: true,
    aliases: 'cashu ecash nutzap nip60 nip61 sats balance mint ウォレット 残高 財布 ミント',
    since: 27,
    mount: gated(27, 'wtab.unsupported', mountWallet),
  },
  {
    id: 'channels',
    title: 'view.channels',
    hint: 'view.channels.hint',
    launch: true,
    aliases: 'chat rooms public nip28 チャット 部屋 ルーム',
    since: CHANNELS_SINCE,
    mount: gated(CHANNELS_SINCE, 'channel.unsupported', mountChannels),
  },
  {
    ...feed('channel', false),
    mount: gated(CHANNELS_SINCE, 'channel.unsupported', (el, env) => mountFeed(el, env, 'channel')),
  },
  {
    id: 'media',
    title: 'view.media',
    hint: 'view.media.hint',
    launch: false,
    mount: mountMedia,
  },
  {
    id: 'articles',
    title: 'view.articles',
    hint: 'view.articles.hint',
    launch: true,
    aliases: 'article write long form blog markdown nip23 記事 書く 長文 ブログ',
    mount: mountArticles('home'),
  },
  // Saved layouts from before Articles had a home: the same tab, opening at Write.
  {
    id: 'write',
    title: 'view.write',
    hint: 'view.articles.hint',
    launch: false,
    mount: mountArticles('write'),
  },
  {
    id: 'compose',
    title: 'view.compose',
    hint: 'view.compose.hint',
    launch: true,
    aliases: 'post write new note compose 書く ノート',
    mount: mountCompose,
  },
  {
    id: 'account',
    title: 'view.account',
    hint: 'view.account.hint',
    launch: true,
    aliases:
      'sign in login log in signin nsec npub key bunker extension ログイン サインイン 鍵 切り替え',
    mount: mountAccount,
  },
  {
    id: 'settings',
    title: 'view.settings',
    hint: 'view.settings.hint',
    launch: true,
    aliases: 'options preferences config 環境設定',
    mount: mountSettings,
  },
  {
    id: 'relays',
    title: 'view.relays',
    hint: 'view.relays.hint',
    launch: true,
    aliases: 'servers connections network nip65 接続 サーバー',
    mount: mountRelays,
  },
  {
    id: 'stats',
    title: 'view.stats',
    hint: 'view.stats.hint',
    launch: true,
    aliases: 'statistics metrics numbers health cache network 状態 数字 キャッシュ',
    mount: mountStats,
  },
  {
    id: 'docs',
    title: 'view.docs',
    hint: 'view.docs.hint',
    launch: true,
    // Its pages are found by their own names (`wm/choices.ts`).
    aliases: 'help manual guide documentation ヘルプ 使い方 説明',
    mount: mountDocs,
  },
];

/** What the engine said it speaks (0 until it has): a view it cannot serve is not offered anywhere. */
let served = 0;
export const setServed = (version: number): void => void (served = version);
export const serves = (since: number): boolean => served >= since;
export const offered = (v: ViewDef): boolean => v.launch && (v.since ?? 0) <= served;

/** Tab ids are `<view id>` or `<view id>~<instance>`: every view can be open several times. */
export const kindOf = (tab: string): string => {
  const kind = tab.split('~')[0] ?? tab;
  return kind === 'applet' ? 'napplet' : kind;
};
const BY_ID: ReadonlyMap<string, ViewDef> = new Map(VIEWS.map((v) => [v.id, v]));
export const viewOf = (tab: string): ViewDef | undefined => BY_ID.get(kindOf(tab));
/** First free tab id for another instance of `kind`. */
export function freshTab(kind: string, used: ReadonlySet<string>): string {
  if (!used.has(kind)) return kind;
  for (let n = 2; ; n++) if (!used.has(`${kind}~${n}`)) return `${kind}~${n}`;
}
