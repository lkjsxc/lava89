// 投稿リズム：読み込んだ投稿を曜日と時間帯で数える（docs/interface-profile.md#p5-posting-rhythm）。
import type { rhythmEn } from './strings-rhythm-en.ts';

export const rhythmJa: Record<keyof typeof rhythmEn, string> = {
  'view.rhythm': '投稿リズム',
  'view.rhythm.hint': '曜日・時間帯別の投稿傾向',
  'rhythm.kinds': '集計対象',
  'rhythm.days': '日 月 火 水 木 金 土',
  'rhythm.daysLong': '日曜 月曜 火曜 水曜 木曜 金曜 土曜',
  'rhythm.peakHour': '最も多い時間帯',
  'rhythm.peakDay': '最も多い曜日',
  'rhythm.two': '{a}と{b}',
  'rhythm.even': '特に多い時間帯や曜日はありません。',
  'rhythm.cell': '{day} {from}〜{to}：{count}件',
  'rhythm.day': '{day}：{count}件',
  'rhythm.hour': '{from}〜{to}：{count}件',
  'rhythm.grid': '曜日と時間帯ごとの件数。{summary}',
  'rhythm.fewer': '少ない',
  'rhythm.more': '多い',
  'rhythm.basis.posts':
    'リレーから取得した最近の投稿{count}件を集計しています（{from}〜{to}）。時刻はこの端末のタイムゾーン（{zone}）です。',
  'rhythm.basis.replies':
    'リレーから取得した最近の返信{count}件を集計しています（{from}〜{to}）。時刻はこの端末のタイムゾーン（{zone}）です。',
  'rhythm.basis.all':
    'リレーから取得した最近の公開イベント{count}件を、kindを問わず集計しています（{from}〜{to}）。時刻はこの端末のタイムゾーン（{zone}）です。',
  'rhythm.older': 'さらに古い分も集計',
  'rhythm.reading': '古い分をリレーから読み込んでいます…',
  'rhythm.end': 'これより古いデータはリレーから取得できませんでした。',
  'rhythm.limit': '集計対象は最大{count}件までです。',
  'rhythm.empty': '集計できるデータがリレーから取得できませんでした。',
  'rhythm.sparse': 'まだ件数が少ないため、傾向は参考程度にとどまります。',
};
