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
    '金額は各受領証の請求書の額で、署名された依頼と照合済みです。受領証は支払いの証明ではありません。',
  'zaps.checked': '受け取る人のウォレットサーバーで確認済み',
  'zaps.to': 'へ',
  'zaps.note': 'ザップされた投稿',
  'zaps.profile': 'プロフィールへのザップ',
  'zaps.empty': 'まだザップはありません。リレーから届きしだい、ここに並びます。',
};
