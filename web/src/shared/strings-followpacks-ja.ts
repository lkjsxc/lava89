// フォローパック：フォローしたい人をまとめた NIP-51 の公開リスト（docs/design.md#follow-packs）。
import type { followPacksEn } from './strings-followpacks-en.ts';

export const followPacksJa: Record<keyof typeof followPacksEn, string> = {
  'view.follow-packs': 'フォローパック',
  'view.follow-packs.hint': '他のユーザーが作成した、フォローする人のリスト',
  'view.follow-pack': 'フォローパック',
  'fpacks.unsupported': 'このバージョンの lava89 ではフォローパックを表示できません。',
  'fpacks.scope': '誰のパック',
  'fpacks.following': 'フォロー',
  'fpacks.global': '全員',
  'fpacks.basis':
    '接続中のリレーが返したパックを新しい順に表示しています。他のリレーにもある場合があります。',
  'fpacks.loading': 'リレーにフォローパックを問い合わせています…',
  'fpacks.empty.following': 'フォロー中の人のフォローパックは、接続中のリレーにありません。',
  'fpacks.empty.global': '接続中のリレーからフォローパックは見つかりませんでした。',
  'fpacks.seeEveryone': '全員のパックを見る',
  'fpacks.people': '{count}人',
  'fpacks.people.one': '1人',
  'fpacks.followed': 'うち{count}人をフォロー中',
  'fpacks.allFollowed': '全員フォロー中',
  'fpacks.mine': '自分のパック',
  'fpack.looking': 'このパックをリレーで探しています…',
  'fpack.notFound':
    'このパックは接続中のリレーに見つかりません。削除・更新されたか、未接続のリレーにある可能性があります。',
  'fpack.followNew': '未フォローの{count}人をフォロー',
  'fpack.followSelected': '選択した{count}人をフォロー',
  'fpack.selectNew': '未フォローの人をすべて選択',
  'fpack.select': '{name}を選択',
  'fpack.allFollowed': 'このパックの全員をフォローしています。',
  'fpack.you': '自分',
  'fpack.muted': 'ミュート中',
  'fpack.limited':
    'このパックには{count}人より多く含まれるため、最初の{count}人のみ表示しています。',
  'fpack.membersLoading': 'パックのメンバーを読み込んでいます…',
  'fpack.sending': 'フォローしています…',
  'fpack.sent': '{count}人をフォローしました。',
  'fpack.sent.one': '1人をフォローしました。',
  'fpack.copy': 'パックのアドレスをコピー（naddr）',
  'fail.what.followMany': 'フォローに追加できませんでした',
  'actionWindow.followMany': '{target}人をフォローに追加しました',
  'actionWindow.failed.followMany': '{target}人をフォローに追加できませんでした',
};
