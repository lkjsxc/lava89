// View registry: every kind of tab a pane can show.
import { mountNappletHome } from '../napplets/napplet-home.ts';
import { mountNapplet } from '../napplets/napplet-view.ts';
import type { Key } from '../shared/i18n.ts';
import type { ShareCapability } from '../shared/tab-link.ts';
import { mountAccount } from './account.ts';
import { mountActivity } from './activity.ts';
import { mountArticles } from './articles.ts';
import { CHANNELS_SINCE } from './channel-parts.ts';
import { mountChannels } from './channels.ts';
import { checkView } from './check.ts';
import { mountCompose } from './compose.ts';
import { CUSTOM_SINCE, mountCustomFeed } from './custom-feed.ts';
import { mountDocs } from './docs.ts';
import { mountEmojiTab } from './emoji-tab.ts';
import { mountEventJson } from './event-json.ts';
import { mountFeed } from './feed.ts';
import { gated } from './gated.ts';
import { mountLogin } from './login.ts';
import { liveViews } from './live.ts';
import { mountMedia } from './media.ts';
import { mountMessage } from './message.ts';
import { mountMessages } from './messages.ts';
import { mountMyActivity } from './my-activity.ts';
import { mountOldMessage } from './old-message.ts';
import { mountOldMessages, OLD_MESSAGES_SINCE } from './old-messages.ts';
import { mountProfileEdit } from './profile-edit.ts';
import { mountRelay } from './relay.ts';
import { rhythmView } from './rhythm.ts';
import { mountSettings } from './settings.ts';
import { mountStats } from './stats.ts';
import { UTILITY_VIEWS } from './utility-views.ts';
import type { ViewDef } from './view-def.ts';
import { mountWallet } from './wallet.ts';
import { mountWelcome } from './welcome.ts';
import { mountZapTab } from './zap-tab.ts';

export type { OpenOpts, ViewDef, ViewEnv } from './view-def.ts';

const feed = (id: string, share: ShareCapability, launch = true, aliases = ''): ViewDef => ({
  id,
  share,
  title: `view.${id}` as Key,
  hint: `view.${id}.hint` as Key,
  launch,
  aliases,
  mount: (el, env) => mountFeed(el, env, id),
});

/** A launchable tab of the reader's own (`share: 'own'`) titled by `view.<id>`. */
const own = (id: string, aliases: string, mount: ViewDef['mount']): ViewDef => ({
  id,
  share: 'own',
  title: `view.${id}` as Key,
  hint: `view.${id}.hint` as Key,
  launch: true,
  aliases,
  mount,
});

export const VIEWS: readonly ViewDef[] = [
  feed('home', 'public', true, 'timeline tl タイムライン フォロー'),
  {
    ...feed('their-home', 'public', false),
    since: 5,
    mount: gated(5, 'home.unsupported', (el, env) => mountFeed(el, env, 'their-home')),
  },
  {
    ...feed('custom', 'public', false),
    since: CUSTOM_SINCE,
    mount: gated(CUSTOM_SINCE, 'custom.unsupported', mountCustomFeed),
  },
  {
    id: 'napplet',
    share: 'native',
    title: 'napplet.section',
    hint: 'napplet.section',
    launch: false,
    since: 24,
    mount: gated(24, 'napplet.engine', mountNapplet),
  },
  {
    id: 'napplets',
    share: 'own',
    title: 'napplets.home',
    hint: 'napplets.hint',
    launch: false,
    since: 24,
    mount: gated(24, 'napplet.engine', mountNappletHome),
  },
  feed('global', 'public', true, 'public firehose 全体'),
  feed('notifications', 'own', true, 'mentions replies 返信 メンション'),
  ...UTILITY_VIEWS,
  {
    id: 'activity',
    share: 'own',
    title: 'view.activity',
    hint: 'view.activity.hint',
    launch: true,
    aliases: 'following follows people フォロー 動き',
    mount: mountActivity,
  },
  {
    id: 'my-activity',
    share: 'unsupported',
    title: 'view.my-activity',
    hint: 'view.my-activity.hint',
    launch: false,
    mount: mountMyActivity,
  },
  feed('bookmarks', 'own', true, 'saved 保存'),
  {
    id: 'messages',
    share: 'own',
    title: 'view.messages',
    hint: 'view.messages.hint',
    launch: true,
    since: 6,
    mount: gated(6, 'dm.unsupported', mountMessages),
  },
  {
    id: 'message',
    share: 'unsupported',
    title: 'dm.message',
    hint: 'view.message.hint',
    launch: false,
    since: 6,
    mount: gated(6, 'dm.unsupported', mountMessage),
  },
  {
    id: 'old-messages',
    share: 'own',
    title: 'view.old-messages',
    hint: 'view.old-messages.hint',
    launch: false,
    since: OLD_MESSAGES_SINCE,
    mount: gated(OLD_MESSAGES_SINCE, 'dm.old.unsupported', mountOldMessages),
  },
  {
    id: 'old-message',
    share: 'unsupported',
    title: 'view.old-message',
    hint: 'view.old-message.hint',
    launch: false,
    since: OLD_MESSAGES_SINCE,
    mount: gated(OLD_MESSAGES_SINCE, 'dm.old.unsupported', mountOldMessage),
  },
  feed('search', 'public', true, 'find 探す'),
  feed('hashtag', 'public', false),
  { ...feed('relay', 'public', false), mount: mountRelay },
  feed('thread', 'public', false),
  {
    id: 'event-json',
    share: 'unsupported',
    title: 'view.event-json',
    launch: false,
    mount: gated(24, 'eventJson.unsupported', mountEventJson),
  },
  feed('profile', 'public', false),
  {
    id: 'zap',
    share: 'unsupported',
    title: 'act.zap',
    hint: 'act.zap',
    launch: false,
    mount: mountZapTab,
  },
  {
    id: 'profile-edit',
    share: 'own',
    title: 'view.profile-edit',
    hint: 'view.profile-edit.hint',
    launch: false,
    mount: mountProfileEdit,
  },
  rhythmView,
  feed('following', 'public', false),
  feed('followers', 'public', false),
  {
    id: 'emojis',
    share: 'own',
    title: 'view.emojis',
    hint: 'view.emojis.hint',
    launch: true,
    aliases: 'emoji custom stickers sets reactions shortcode 絵文字 カスタム スタンプ リアクション',
    mount: mountEmojiTab,
  },
  {
    id: 'wallet',
    share: 'own',
    title: 'view.wallet',
    hint: 'view.wallet.hint',
    launch: true,
    aliases: 'cashu ecash nutzap nip60 nip61 sats balance mint ウォレット 残高 財布 ミント',
    since: 27,
    mount: gated(27, 'wtab.unsupported', mountWallet),
  },
  {
    id: 'channels',
    share: 'own',
    title: 'view.channels',
    hint: 'view.channels.hint',
    launch: true,
    aliases: 'chat rooms public nip28 チャット 部屋 ルーム',
    since: CHANNELS_SINCE,
    mount: gated(CHANNELS_SINCE, 'channel.unsupported', mountChannels),
  },
  {
    ...feed('channel', 'public', false),
    mount: gated(CHANNELS_SINCE, 'channel.unsupported', (el, env) => mountFeed(el, env, 'channel')),
  },
  {
    id: 'media',
    share: 'own',
    title: 'view.media',
    hint: 'view.media.hint',
    launch: false,
    mount: mountMedia,
  },
  {
    id: 'articles',
    share: 'own',
    title: 'view.articles',
    hint: 'view.articles.hint',
    launch: true,
    aliases: 'article write long form blog markdown nip23 記事 書く 長文 ブログ',
    mount: mountArticles('home'),
  },
  // Saved layouts from before Articles had a home: the same tab, opening at Write.
  {
    id: 'write',
    share: 'own',
    title: 'view.write',
    hint: 'view.articles.hint',
    launch: false,
    mount: mountArticles('write'),
  },
  {
    id: 'compose',
    share: 'own',
    title: 'view.compose',
    hint: 'view.compose.hint',
    launch: true,
    aliases: 'post write new note compose 書く ノート',
    mount: mountCompose,
  },
  {
    id: 'account',
    share: 'own',
    title: 'view.account',
    hint: 'view.account.hint',
    launch: true,
    aliases:
      'accounts switch remove backup protect lock profile 切り替え アカウント 削除 バックアップ',
    mount: mountAccount,
  },
  {
    id: 'login',
    share: 'own',
    title: 'view.login',
    hint: 'view.login.hint',
    launch: true,
    aliases:
      'sign in login log in signin create new account nsec npub key bunker extension signer ログイン サインイン 鍵 新規',
    mount: mountLogin,
  },
  own('settings', 'options preferences config 環境設定', mountSettings),
  checkView,
  own('stats', 'statistics metrics numbers health cache network 状態 数字 キャッシュ', mountStats),
  {
    id: 'docs',
    share: 'own',
    title: 'view.docs',
    hint: 'view.docs.hint',
    launch: true,
    // Its pages are found by their own names (`wm/choices.ts`).
    aliases: 'help manual guide documentation ヘルプ 使い方 説明',
    mount: mountDocs,
  },
  own('welcome', 'start intro about getting started はじめに 紹介', mountWelcome),
];

/** What the engine said it speaks (0 until it has): a view it cannot serve is not offered anywhere. */
let served = 0;
export const setServed = (version: number): void => void (served = version);
export const serves = (since: number): boolean => served >= since;
export const offered = (v: ViewDef): boolean => v.launch && (v.since ?? 0) <= served;

/** Tab ids are `<view id>` or `<view id>~<instance>`: every view can be open several times. */
export const kindOf = (tab: string): string =>
  (tab.split('~')[0] ?? tab).replace(/^applet$/, 'napplet');
const BY_ID: ReadonlyMap<string, ViewDef> = new Map(VIEWS.map((v) => [v.id, v]));
export const viewOf = (tab: string): ViewDef | undefined => BY_ID.get(kindOf(tab));
/** First free tab id for another instance of `kind`. */
export function freshTab(kind: string, used: ReadonlySet<string>): string {
  if (!used.has(kind)) return kind;
  for (let n = 2; ; n++) if (!used.has(`${kind}~${n}`)) return `${kind}~${n}`;
}
