// The Check tab in Japanese (docs/design.md#check-tab).
import type { checkEn } from './strings-check-en.ts';

export const checkJa: Record<keyof typeof checkEn, string> = {
  'view.check': '確認',
  'view.check.hint': 'NIP-05の名前、ライトニングアドレス、投稿、鍵の確認',
  'check.kinds': '確認対象',
  'check.kind.name': '名前',
  'check.kind.name.hint': 'alice@example.com のようなNIP-05の名前',
  'check.kind.lightning': 'ライトニング',
  'check.kind.lightning.hint': 'alice@wallet.example のようなライトニングアドレス',
  'check.kind.post': '投稿',
  'check.kind.post.hint': 'note1・nevent1・naddr1のコード、またはイベントID',
  'check.kind.person': '人',
  'check.kind.person.hint': 'npub1・nprofile1のコード、または16進数の公開鍵',
  'check.field': '確認する名前・ライトニングアドレス・投稿・鍵',
  'check.place.name': '例：alice@example.com',
  'check.place.lightning': '例：alice@wallet.example',
  'check.place.post': 'note1…、nevent1…、naddr1…、イベントID',
  'check.place.person': 'npub1…、nprofile1…、16進数の鍵',
  'check.go': '確認',
  'check.ask': '{domain}に問い合わせる',
  'check.ask.server': 'サーバーに問い合わせる',
  'check.local': 'この端末だけで確認する',
  'check.ask.note': '{domain}に確認する内容が送信されます。署名・支払い・保存は行いません。',
  'check.ask.note.server':
    '@の後ろのサーバーに確認する内容が送信されます。署名・支払い・保存は行いません。',
  'check.local.note': 'この端末に保存されている情報だけを確認します。リレーには問い合わせません。',
  'check.hex': '16進数64文字は投稿IDにも鍵にもなります。「投稿」か「人」を選んでください。',
  'check.secret':
    'これは秘密鍵です。確認も送信もしていません。貼り付けてよいのはログイン欄だけです。',
  'check.stop': '中止',
  'check.stopped': '確認を中止しました。結果が必要な場合はもう一度確認してください。',
  'check.asking': '{domain}に問い合わせています…',
  'check.looking': 'この端末内を確認しています…',
  'check.signedOut':
    '確認時はアカウントのミュート設定を適用するため、この端末にアカウントが必要です。',
  'check.unavailable': 'このバージョンのlava89では確認できません。',
  'check.name.match':
    '{name}はこの鍵に対応しています。鍵のプロフィールにも同じ名前が記載されています。',
  'check.name.claimMismatch':
    '{domain}の応答では{name}はこの鍵に対応していますが、現在のプロフィールには別のアドレスが記載されています。',
  'check.name.claimUnknown':
    '{domain}の応答では{name}はこの鍵に対応しています。プロフィールがこの端末に保存されていないため、この名前が記載されているかは確認できません。',
  'check.name.none':
    '{domain}から応答がありましたが、{name}に対応する鍵は記載されていませんでした。',
  'check.name.cached':
    '前回の取得時点では、{name}はこの鍵に対応していました。取得日時は不明です。最新の結果を確認するには{domain}に問い合わせてください。',
  'check.name.unavailable':
    'この端末には{name}の確認結果が保存されていません。確認するには{domain}に問い合わせてください。',
  'check.pay.both': '{address}は支払いもザップも受け取れます。',
  'check.pay.only': '{address}は支払いを受け取れますが、ザップは受け取れません。',
  'check.pay.zapUnknown':
    '{address}は支払いを受け取れます。ザップの情報が欠けているか読み取れないため、ザップを受け取れるかは不明です。',
  'check.pay.no': '{address}は支払いを受け取れません。',
  'check.pay.unknown': '{address}が支払いを受け取れるかは不明です。',
  'check.pay.unavailable':
    'この端末には{address}の確認結果が保存されていません。確認するには{domain}に問い合わせてください。',
  'check.ref.held.event': 'この投稿はこの端末に保存されています。',
  'check.ref.held.key': 'この人のプロフィールはこの端末に保存されています。',
  'check.ref.missing.event':
    'この投稿はこの端末に保存されていません。リレーには問い合わせていないため、他の場所にあるかは確認できません。',
  'check.ref.missing.key':
    'この人のプロフィールはこの端末に保存されていません。リレーには問い合わせていないため、他の場所にあるかは確認できません。',
  'check.ref.gone.event': 'この投稿は作者が削除したか、期限が切れています。',
  'check.ref.gone.key': 'この人のプロフィールは削除されたか、期限が切れています。',
  'check.relays.note':
    'この端末が受信したリレーです。最大6件まで、この端末にデータが保存されている間だけ記録されます。他のリレーにも存在する可能性があります。今回はどのリレーにも問い合わせていません。',
  'check.restricted': 'ミュートしているか公開されていないため、何も表示しません。',
  'check.err.invalid.name':
    'NIP-05の名前の形式ではありません。name@example.com のように小文字で入力してください。',
  'check.err.invalid.lightning':
    'ライトニングアドレスの形式ではありません。name@wallet.example のように入力してください。',
  'check.err.invalid.post':
    'lava89で読み取れる投稿のコードやイベントIDではありません。すべてコピーできているか確認してください。',
  'check.err.invalid.person':
    'lava89で読み取れる鍵ではありません。すべてコピーできているか確認してください。',
  'check.err.ambiguous': '複数の形式に該当します。上で確認対象を選んでください。',
  'check.err.unsupported':
    '確認できるのはノート・プロフィール・記事です。このコードは別のkindのイベントを指しています。',
  'check.err.tooLarge': '長すぎて確認できません。',
  'check.err.busy': '確認は1秒に1回、同時に2件までです。少し待ってからもう一度お試しください。',
  'check.err.timeout': '{domain}から10秒以内に応答がありませんでした。',
  'check.err.timeout.local': '時間内に応答がありませんでした。もう一度お試しください。',
  'check.err.blocked':
    'ブラウザが{domain}からの応答を読み取れませんでした。サーバーがWebアプリからの読み取りを許可していない（CORS）か、接続に失敗したかのどちらかですが、ブラウザからは原因を判別できません。',
  'check.err.document.name':
    '{domain}から応答がありましたが、正しいNIP-05の文書ではありませんでした。',
  'check.err.document.lightning':
    '{domain}から応答がありましたが、正しいライトニングの支払い情報（LNURL-pay）ではありませんでした。',
  'check.err.mismatch': '{domain}は{name}に対して、想定とは別の鍵を返しました。',
  'check.err.http': '{domain}は文書の代わりにHTTP {status}を返しました。',
  'check.err.http404':
    '{domain}からHTTP 404（見つかりません）が返されました。そこに文書はありません。',
  'check.err.cancelled':
    'アカウントが切り替わったか、lava89が再接続したため、確認を中止しました。もう一度お試しください。',
  'check.err.account':
    'この端末でアカウントの準備ができていないため、確認していません。ロックを解除するかログインしてから、もう一度お試しください。',
  'check.f.key': '鍵',
  'check.f.profile': 'プロフィール',
  'check.f.source': '取得元',
  'check.f.checked': '確認した時刻',
  'check.f.pay': '支払い',
  'check.f.zap': 'ザップ',
  'check.f.range': '金額',
  'check.f.signer': 'ザップの受領書の署名',
  'check.f.kind': 'kind',
  'check.f.author': '作者',
  'check.f.created': '署名した時刻',
  'check.f.relays': '受け取ったリレー',
  'check.v.yes': 'はい',
  'check.v.no': 'いいえ',
  'check.v.unknown': '不明',
  'check.v.range': '{min}〜{max}',
  'check.v.fresh': '{domain}（HTTPSで今取得）',
  'check.v.cached': 'この端末に保存（取得日時不明）',
  'check.v.device': 'この端末',
  'check.v.none': '記録なし',
  'check.v.kind': '{label}（kind {kind}）',
  'check.claim.match': '{name}が記載されている',
  'check.claim.mismatch': '別のアドレスが記載されている',
  'check.claim.unavailable': 'この端末に未保存',
  'check.claim.notRequested': '未確認',
  'check.k.0': 'プロフィール',
  'check.k.1': 'ノート',
  'check.k.30023': '記事',
  'check.k.other': 'イベント',
  'check.openProfile': 'プロフィールを開く',
  'check.openPost': '投稿を開く',
};
