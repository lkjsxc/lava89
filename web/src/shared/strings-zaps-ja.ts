// ザップタブ：ザップの流れ（docs/design.md#zaps-tab）。
import type { zapsEn } from './strings-zaps-en.ts';

export const zapsJa: Record<keyof typeof zapsEn, string> = {
  'view.zaps': 'ザップ',
  'view.zaps.hint': 'リアルタイムのザップ一覧（送信者、受信者、金額）',
  'zaps.unsupported': 'このバージョンの lava89 ではザップを表示できません。',
  'zaps.scope': '表示対象',
  'zaps.global': '全員',
  'zaps.following': 'フォロー',
  'zaps.me': '自分',
  'zaps.total': '{count}件 · {amount} sats',
  'zaps.total.hint': '表示中のザップの合計',
  'zaps.board': '受け取り上位',
  'zaps.board.hint': '表示中のザップで受け取った sats が多い人',
  'zaps.board.person': '{name}：{count}件 · {amount} sats',
  'zaps.basis':
    '合計対象は、受信者自身のウォレットサーバーが確認したザップのみです。受領証は支払いの証明にはなりません。',
  'zaps.unconfirmed': '最新の受領証のうち未確認：{count}件',
  'zaps.unconfirmed.hint':
    'この表示で受信した最新の受領証のうち、未確認のもの、または受信者自身のウォレットサーバーによる署名ではないものです。一覧にも合計にも含めていません。',
  'zaps.to': 'へ',
  'zap.unverified': '未確認',
  'zap.unverified.hint':
    '受信者のウォレットサーバーに問い合わせられないため、このザップと金額を確認できません。合計には含めていません。',
  'zap.toProfile': 'プロフィールへのザップ',
  'zaps.profile': 'プロフィールへのザップ',
  'zaps.empty':
    '確認済みのザップはまだありません。受信者のウォレットサーバーが確認したものから順に表示されます。',
};
