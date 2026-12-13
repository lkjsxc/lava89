// The Check tab in Japanese (docs/design.md#check-tab).
import type { checkEn } from './strings-check-en.ts';

export const checkJa: Record<keyof typeof checkEn, string> = {
  'view.check': '確認',
  'view.check.hint': 'NIP-05の名前、ライトニングアドレス、投稿、鍵を確かめる',
  'check.kinds': '確かめるもの',
  'check.kind.name': '名前',
  'check.kind.name.hint': 'alice@example.com のようなNIP-05の名前',
  'check.kind.lightning': 'ライトニング',
  'check.kind.lightning.hint': 'alice@wallet.example のようなライトニングアドレス',
  'check.kind.post': '投稿',
  'check.kind.post.hint': 'note1・nevent1・naddr1のコード、またはイベントID',
  'check.kind.person': '人',
  'check.kind.person.hint': 'npub1・nprofile1のコード、または16進数の公開鍵',
  'check.field': '確かめる名前・ライトニングアドレス・投稿・鍵',
  'check.place.name': '例：alice@example.com',
  'check.place.lightning': '例：alice@wallet.example',
  'check.place.post': 'note1…、nevent1…、naddr1…、イベントID',
  'check.place.person': 'npub1…、nprofile1…、16進数の鍵',
  'check.go': '確認',
  'check.ask': '{domain}に問い合わせる',
  'check.ask.server': 'サーバーに問い合わせる',
  'check.local': 'この端末だけで見る',
  'check.ask.note': '{domain}には確かめる内容が伝わります。署名・支払い・保存はしません。',
  'check.ask.note.server':
    '@の後ろのサーバーには確かめる内容が伝わります。署名・支払い・保存はしません。',
  'check.local.note': 'この端末にあるものだけを見ます。リレーには問い合わせません。',
  'check.hex': '16進数64文字は投稿IDにも鍵にもなります。「投稿」か「人」を選んでください。',
  'check.secret':
    'これは秘密鍵です。確認も送信もしていません。貼り付けてよいのはサインインの欄だけです。',
  'check.stop': '止める',
  'check.stopped': '止めました。答えが要るときはもう一度確認してください。',
  'check.asking': '{domain}に問い合わせています…',
  'check.looking': 'この端末を調べています…',
  'check.signedOut': '確認はアカウントのミュートに沿って読むため、この端末にアカウントが必要です。',
  'check.unavailable': 'このバージョンのlava89では確認できません。',
  'check.name.match': '{name}はこの鍵のものです。鍵のプロフィールにもそう書かれています。',
  'check.name.claimMismatch':
    '{domain}によると{name}はこの鍵のものですが、鍵の今のプロフィールには別のアドレスが書かれています。',
  'check.name.claimUnknown':
    '{domain}によると{name}はこの鍵のものです。鍵のプロフィールがこの端末にないため、そこにこの名前が書かれているかはわかりません。',
  'check.name.none': '{domain}は答えましたが、{name}の鍵は載っていませんでした。',
  'check.name.cached':
    'この端末が前に見たとき、{name}はこの鍵のものでした。いつの情報かはわかりません。今の答えは{domain}に問い合わせてください。',
  'check.name.unavailable':
    'この端末には{name}の答えが残っていません。{domain}に問い合わせると確かめられます。',
  'check.pay.both': '{address}は支払いもザップも受け取れます。',
  'check.pay.only': '{address}は支払いを受け取れますが、ザップは受け取れません。',
  'check.pay.zapUnknown':
    '{address}は支払いを受け取れます。ザップの情報が欠けているか読めないため、ザップを受け取れるかはわかりません。',
  'check.pay.no': '{address}は支払いを受け取れません。',
  'check.pay.unknown': '{address}が支払いを受け取れるかはわかりません。',
  'check.pay.unavailable':
    'この端末には{address}の答えが残っていません。{domain}に問い合わせると確かめられます。',
  'check.ref.held.event': 'この端末はこの投稿を持っています。',
  'check.ref.held.key': 'この端末はこの人のプロフィールを持っています。',
  'check.ref.missing.event':
    'この端末はこの投稿を持っていません。リレーには問い合わせていないので、ほかの場所にあるかどうかはこれではわかりません。',
  'check.ref.missing.key':
    'この端末はこの人のプロフィールを持っていません。リレーには問い合わせていないので、ほかの場所にあるかどうかはこれではわかりません。',
  'check.ref.gone.event': 'この投稿は作者が削除したか、期限が切れています。',
  'check.ref.gone.key': 'この人のプロフィールは削除されたか、期限が切れています。',
  'check.relays.note':
    'この端末が受け取ったリレーです。最大6つで、この端末がそれを持っている間だけ覚えています。ほかのリレーにもあるかもしれません。今回はどこにも問い合わせていません。',
  'check.restricted': 'ミュートしているか公開されていないため、何も表示しません。',
  'check.err.invalid.name':
    'NIP-05の名前の形ではありません。name@example.com のように小文字で書きます。',
  'check.err.invalid.lightning':
    'ライトニングアドレスの形ではありません。name@wallet.example のように書きます。',
  'check.err.invalid.post':
    'lava89が読める投稿のコードやイベントIDではありません。全部コピーできているか確かめてください。',
  'check.err.invalid.person':
    'lava89が読める鍵ではありません。全部コピーできているか確かめてください。',
  'check.err.ambiguous': '複数の意味に取れます。上で確かめるものを選んでください。',
  'check.err.unsupported':
    '確かめられるのはノート・プロフィール・記事です。このコードは別の種類のイベントを指しています。',
  'check.err.tooLarge': '長すぎて確認できません。',
  'check.err.busy': '確認は1秒に1回、同時に2件までです。少し待ってからもう一度どうぞ。',
  'check.err.timeout': '{domain}から10秒以内に答えがありませんでした。',
  'check.err.timeout.local': '時間内に答えがありませんでした。もう一度どうぞ。',
  'check.err.blocked':
    'ブラウザが{domain}の答えを読めませんでした。サーバーがWebアプリからの読み取りを許していない（CORS）か、接続に失敗したかのどちらかです。ブラウザはどちらなのかを教えてくれません。',
  'check.err.document.name': '{domain}は答えましたが、正しいNIP-05の文書ではありませんでした。',
  'check.err.document.lightning':
    '{domain}は答えましたが、正しいライトニングの支払い情報（LNURL-pay）ではありませんでした。',
  'check.err.mismatch': '{domain}は{name}に、期待していたのとは別の鍵を示しています。',
  'check.err.http': '{domain}は文書の代わりにHTTP {status}を返しました。',
  'check.err.http404':
    '{domain}は「見つからない」（HTTP 404）と答えました。そこに文書はありません。',
  'check.err.cancelled':
    'アカウントが変わったか、lava89がつなぎ直したため、確認を止めました。もう一度どうぞ。',
  'check.err.account':
    'この端末でアカウントの準備ができていないため、確認していません。ロックを解除するかサインインしてから、もう一度どうぞ。',
  'check.f.key': '鍵',
  'check.f.profile': 'そのプロフィール',
  'check.f.source': '答えの出どころ',
  'check.f.checked': '確認した時刻',
  'check.f.pay': '支払い',
  'check.f.zap': 'ザップ',
  'check.f.range': '金額',
  'check.f.signer': 'ザップの受領書の署名',
  'check.f.kind': '種類',
  'check.f.author': '作者',
  'check.f.created': '署名した時刻',
  'check.f.relays': '受け取ったリレー',
  'check.v.yes': 'はい',
  'check.v.no': 'いいえ',
  'check.v.unknown': 'わからない',
  'check.v.range': '{min}〜{max}',
  'check.v.fresh': '{domain}（今、HTTPSで）',
  'check.v.cached': 'この端末に保存（いつのものかは不明）',
  'check.v.device': 'この端末',
  'check.v.none': '記録なし',
  'check.v.kind': '{label}（種類{kind}）',
  'check.claim.match': '{name}と書かれている',
  'check.claim.mismatch': '別のアドレスが書かれている',
  'check.claim.unavailable': 'この端末にない',
  'check.claim.notRequested': '確かめていない',
  'check.k.0': 'プロフィール',
  'check.k.1': 'ノート',
  'check.k.30023': '記事',
  'check.k.other': 'イベント',
  'check.openProfile': 'プロフィールを開く',
  'check.openPost': '投稿を開く',
};
