//! Shared English/Japanese interface table. Unknown text retains its source.
use crate::appearance::Language;

pub const WORDS: &[(&str, &str)] = &[
    ("Tabs and interface", "タブと表示"),
    ("Middle click closes tabs", "中クリックでタブを閉じる"),
    ("Tab width", "タブの幅"),
    ("Fit title", "タイトルに合わせる"),
    ("Interface scale", "表示倍率"),
    ("Workspace", "ワークスペース"),
    ("Name", "名前"),
    ("Connection", "接続"),
    (
        "Data saver: load media on press; pause prefetch",
        "データ節約: 押して画像を読み込み、先読みを停止",
    ),
    ("Close others", "他のタブを閉じる"),
    ("Close to the right", "右側のタブを閉じる"),
    ("Duplicate", "複製"),
    ("Keep", "固定する"),
    ("Pin", "ピン留め"),
    ("Unpin", "ピン留めを外す"),
    ("Move to workspace", "ワークスペースへ移動"),
    ("All tabs", "すべてのタブ"),
    ("Filter tabs", "タブを絞り込む"),
    ("Connected", "接続中"),
    ("In use", "使用中"),
    ("Requests waiting", "待機中のリクエスト"),
    ("Notes cached", "保存した投稿"),
    ("How relays are chosen", "リレーの選び方"),
    ("Load image", "画像を読み込む"),
    ("Load video", "動画を読み込む"),
    ("Load audio", "音声を読み込む"),
    ("Show more", "続きを読む"),
    ("Show less", "折りたたむ"),
    ("Add a key", "鍵を追加"),
    ("Browse", "読む"),
    (
        "Read without an account. Your cache stays on this device.",
        "アカウントなしで読めます。キャッシュはこの端末に保存します。",
    ),
    ("Japanese notes · show all", "日本語の投稿 · すべて表示"),
    ("English notes · show all", "英語の投稿 · すべて表示"),
    ("Data saver · load note", "データ節約 · 投稿を読み込む"),
    ("Split right", "右に分割"),
    ("Split down", "下に分割"),
    ("Widen", "広げる"),
    ("Narrow", "狭める"),
    ("Close tile", "タイルを閉じる"),
    ("Reset layout", "配置を初期化"),
    ("Undo", "元に戻す"),
    ("Add an account", "アカウントを追加"),
    ("Create a new key", "新しい鍵を作成"),
    ("Use signer extension", "署名拡張機能を使う"),
    ("Import", "インポート"),
    ("Use", "使う"),
    ("Remove", "削除"),
    ("Back up key", "鍵をバックアップ"),
    ("Hide", "隠す"),
    ("Privacy", "プライバシー"),
    ("Start", "始める"),
    ("Welcome to lava89", "lava89へようこそ"),
    ("Open in this tab", "このタブで開く"),
    ("Notes from people you follow", "フォローしている人の投稿"),
    ("Everything your relays carry", "リレーで見つかる投稿"),
    (
        "Replies, mentions, reactions",
        "返信・メンション・リアクション",
    ),
    ("Find notes and people", "投稿と人を探す"),
    ("Write a note", "投稿を書く"),
    ("Connections and relay lists", "接続とリレーリスト"),
    ("Keys and signers", "鍵と署名"),
    ("Theme and reading", "テーマと読みやすさ"),
    ("Getting started and shortcuts", "使い方"),
    ("offline, showing cache", "オフライン・キャッシュを表示"),
    ("relays", "リレー"),
    ("connecting", "接続中"),
    ("This is you", "あなたのアカウント"),
    ("Follow", "フォロー"),
    ("Unfollow", "フォロー解除"),
    ("Copy npub", "npubをコピー"),
    ("People", "人"),
    ("Website", "ウェブサイト"),
    ("Image", "画像"),
    (
        "This website opens in a browser tab.",
        "このサイトはブラウザーのタブで開きます。",
    ),
    ("Open website", "サイトを開く"),
    ("Image did not load.", "画像を読み込めませんでした。"),
    ("Try again", "もう一度試す"),
    ("Home", "ホーム"),
    ("Global", "グローバル"),
    ("Search", "検索"),
    ("Compose", "投稿"),
    ("Notifications", "通知"),
    ("More", "その他"),
    ("Accounts", "アカウント"),
    ("Settings", "設定"),
    ("Relays", "リレー"),
    ("Thread", "スレッド"),
    ("Profile", "プロフィール"),
    ("New tab", "新しいタブ"),
    ("Welcome", "ようこそ"),
    ("Sign in or create a key", "ログイン・鍵を作成"),
    ("Open Accounts", "アカウントを開く"),
    ("Open profile", "プロフィールを開く"),
    ("Reply", "返信"),
    ("Repost", "リポスト"),
    ("Like", "いいね"),
    ("Copy link", "リンクをコピー"),
    ("Copy id", "IDをコピー"),
    ("Copy text", "本文をコピー"),
    ("Zap", "Zap"),
    (
        "Zap sending is not available yet.",
        "Zapの送信にはまだ対応していません。",
    ),
    ("Today", "今日"),
    ("Yesterday", "昨日"),
    ("Close", "閉じる"),
    ("Close tab", "タブを閉じる"),
    ("Tile menu", "タイルメニュー"),
    ("Theme", "テーマ"),
    ("Follow the system", "システムに合わせる"),
    ("Light", "ライト"),
    ("Dark", "ダーク"),
    ("Text size", "文字サイズ"),
    ("Small", "小"),
    ("Medium", "中"),
    ("Large", "大"),
    ("Density", "表示密度"),
    ("Comfortable", "標準"),
    ("Compact", "コンパクト"),
    ("Language", "言語"),
    ("Layout", "レイアウト"),
    ("Search or open a view", "検索・ビューを開く"),
    ("Keyboard shortcuts", "キーボードショートカット"),
    ("Dismiss", "閉じる"),
    ("Browse Global", "グローバルを見る"),
    ("See relays", "リレーを見る"),
    ("Post", "投稿"),
    ("Content warning", "コンテンツの警告"),
    ("Reset to the default layout", "初期レイアウトに戻す"),
    (
        "Layouts save automatically on this device.",
        "レイアウトはこの端末に自動保存されます。",
    ),
];

pub fn text(language: Language, source: &str) -> &str {
    if language == Language::English {
        return source;
    }
    WORDS
        .iter()
        .chain(crate::words_extra::WORDS.iter())
        .chain(crate::words_format::WORDS.iter())
        .chain(crate::words_errors::WORDS.iter())
        .find(|(en, _)| *en == source)
        .map_or(source, |(_, ja)| *ja)
}

/// Numbered slots keep user content out of translation keys.
pub fn format(language: Language, source: &str, values: &[&str]) -> String {
    let template = text(language, source);
    let mut result = String::new();
    let mut rest = template;
    while let Some(start) = rest.find('{') {
        result.push_str(&rest[..start]);
        let Some(end) = rest[start..].find('}') else {
            break;
        };
        let end = start + end;
        let index = rest[start + 1..end].parse::<usize>().ok();
        result.push_str(
            index
                .and_then(|i| values.get(i).copied())
                .unwrap_or(&rest[start..=end]),
        );
        rest = &rest[end + 1..];
    }
    result.push_str(rest);
    result
}

pub fn contains(source: &str) -> bool {
    WORDS
        .iter()
        .chain(crate::words_extra::WORDS)
        .chain(crate::words_format::WORDS)
        .chain(crate::words_errors::WORDS)
        .any(|(en, _)| *en == source)
}
