// ザップタブ：ザップの流れ（docs/design.md#zaps-tab）。
import type { zapsEn } from './strings-zaps-en.ts';

export const zapsJa: Record<keyof typeof zapsEn, string> = {
  'view.zaps': 'ザップ',
  'view.zaps.hint': '今飛んでいるザップ。誰から誰へ、いくら',
  'zaps.unsupported': 'この版の lava89 ではザップの流れを表示できません。',
  'zaps.scope': '誰のザップ',
  'zaps.global': 'みんな',
  'zaps.following': 'フォロー',
  'zaps.me': '自分',
  'zaps.total': '{count}件 · {amount} sats',
  'zaps.total.hint': 'ここに並んでいるザップの合計',
  'zaps.board': '受け取り上位',
  'zaps.board.hint': 'ここに並んでいるザップで、受け取った sats が多い人',
  'zaps.board.person': '{name}：{count}件 · {amount} sats',
  'zaps.basis':
    '合計は、受け取る人自身のウォレットサーバーが確認したザップだけです。その受領証は支払いの証明ではありません。',
  'zaps.unconfirmed': '最新の受領証のうち確認できないもの：{count}件',
  'zaps.unconfirmed.hint':
    'この表示で受け取った最新の受領証のうち、まだ確認していないか、受け取る人自身のウォレットサーバーの署名ではないものです。一覧にも合計にも入れていません。',
  'zaps.to': 'へ',
  'zap.unverified': '未確認',
  'zap.unverified.hint':
    '受け取る人のウォレットサーバーに問い合わせられず、このザップと金額を確かめられません。合計には入れていません。',
  'zap.toProfile': 'プロフィールへのザップ',
  'zaps.profile': 'プロフィールへのザップ',
  'zaps.empty':
    'まだ確認済みのザップはありません。受け取る人のウォレットサーバーが確認したものから、ここに並びます。',
};
