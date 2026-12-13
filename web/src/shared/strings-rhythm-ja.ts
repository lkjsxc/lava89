// 投稿リズム：読み込んだ投稿を曜日と時間帯で数える（docs/interface-profile.md#p5-posting-rhythm）。
import type { rhythmEn } from './strings-rhythm-en.ts';

export const rhythmJa: Record<keyof typeof rhythmEn, string> = {
  'view.rhythm': '投稿リズム',
  'view.rhythm.hint': 'いつ投稿しているか、曜日と時間帯で見る',
  'rhythm.kinds': '数えるもの',
  'rhythm.days': '日 月 火 水 木 金 土',
  'rhythm.daysLong': '日曜 月曜 火曜 水曜 木曜 金曜 土曜',
  'rhythm.peakHour': 'いちばん多い時間帯',
  'rhythm.peakDay': 'いちばん多い曜日',
  'rhythm.two': '{a}と{b}',
  'rhythm.even': 'とくに多い時間帯や曜日はありません。',
  'rhythm.cell': '{day} {from}〜{to}：{count}件',
  'rhythm.day': '{day}：{count}件',
  'rhythm.hour': '{from}〜{to}：{count}件',
  'rhythm.grid': '曜日と時間帯ごとの件数。{summary}',
  'rhythm.fewer': '少ない',
  'rhythm.more': '多い',
  'rhythm.basis.posts':
    'リレーから届いた最近の投稿{count}件を数えています（{from}〜{to}）。時刻はこの端末のタイムゾーン（{zone}）です。',
  'rhythm.basis.replies':
    'リレーから届いた最近の返信{count}件を数えています（{from}〜{to}）。時刻はこの端末のタイムゾーン（{zone}）です。',
  'rhythm.basis.all':
    'リレーから届いた最近の公開イベント{count}件を、種類を問わず数えています（{from}〜{to}）。時刻はこの端末のタイムゾーン（{zone}）です。',
  'rhythm.older': 'さらに古い分も数える',
  'rhythm.reading': '古い分をリレーから読み込んでいます…',
  'rhythm.end': 'これより古いものはリレーから届きませんでした。',
  'rhythm.limit': '数えるのは最大{count}件までです。',
  'rhythm.empty': '数えられるものがリレーから届きませんでした。',
  'rhythm.sparse': 'まだ件数が少ないため、傾向はあまりあてになりません。',
};
