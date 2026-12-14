// ライブタブと配信タブ（NIP-53）。英語の訳ではなく日本語として書く。
import type { liveEn } from './strings-live-en.ts';

export const liveJa: Record<keyof typeof liveEn, string> = {
  'view.live': 'ライブ',
  'view.live.hint': 'リレーにあるライブ配信：いま配信中のものと予定',
  'view.stream': '配信',
  'view.stream.hint': 'ひとつのライブ配信とそのチャット',
  'live.unsupported': 'この版の lava89 ではライブ配信を表示できません。',
  'live.scope': '読み込みリレーにある配信だけです。Nostr 全体ではありません。',
  'live.section.live': '配信中',
  'live.section.planned': '予定',
  'live.section.quiet': '更新が止まっている配信',
  'live.section.quiet.hint':
    '配信中か予定と書かれていますが、1時間以上なにも更新がありません。終了の知らせがないまま終わったのかもしれません。',
  'live.section.ended': '終了',
  'live.nothingOnAir': 'いま配信中のものはありません。',
  'live.empty': '読み込みリレーにはまだライブ配信がありません。',
  'live.untitled': '無題の配信',
  'live.badge': '配信中',
  'live.viewers': '{n}人が視聴中',
  'live.since': '{time}から',
  'live.starts': '{time}開始予定',
  'live.updated': '最終更新 {time}',
  'live.endedAt': '{time}に終了',
  'live.play': '再生',
  'live.playRecording': '録画を再生',
  'live.tryPlay': '再生してみる',
  'live.connecting': '接続しています…',
  'live.failed.network': '配信から応答がありません。オフラインかもしれません。',
  'live.failed.format': 'このブラウザーでは、この配信の形式をここで再生できません。',
  'live.failed.source':
    'この配信をここで再生できませんでした。オフラインか、このブラウザーで再生できない形式かもしれません。',
  'live.failed.stalled':
    '配信が始まりません。オフラインか、配信元が他のサイトからの再生を許していないのかもしれません。',
  'live.hls':
    'このブラウザーは lava89 の中で HLS 配信を再生できません。別の場所で開くか、アドレスを VLC などのプレーヤーにコピーしてください。',
  'live.noStream': 'この配信には再生できるアドレスがありません。',
  'live.blockedStream':
    'この配信の再生アドレスは公開されたウェブのアドレスではないため、lava89 では開きません。',
  'live.endedNoRecording': 'この配信は終了しました。録画は公開されていません。',
  'live.quietNote': '1時間以上更新がありません。終了しているかもしれません。',
  'live.retry': 'もう一度',
  'live.openElsewhere': '別の場所で開く',
  'live.copyStream': '配信アドレスをコピー',
  'live.copyAddress': 'この配信のアドレスをコピー',
  'live.loading': '読み込みリレーでこの配信を探しています…',
  'live.missing': 'この配信は読み込みリレーに見つかりません。',
  'live.gone':
    'この配信は表示できなくなりました。削除されたか、公開者かホストをミュートしている可能性があります。',
  'live.publisher': '{name}が公開',
  'live.host.claimed':
    '公開者がホストとして挙げている人です。ホスト本人の署名による確認はありません。',
  'live.host.proven': 'ホスト本人が署名でこの配信を確認しています。',
  'live.chat': 'チャット',
  'live.chat.say': 'チャットに書く',
  'live.chat.send': '送信',
  'live.chat.sending': '送信中…',
  'live.chat.failed': '送れませんでした。',
  'live.chat.pending': 'まだどのリレーにも受け取られていません。',
  'live.chat.empty': '読み込みリレーにはまだチャットがありません。',
  'live.chat.signedout': 'ログインするとチャットに書けます。',
  'live.chat.readonly': '公開鍵だけでログインしているため、チャットに書けません。',
};
