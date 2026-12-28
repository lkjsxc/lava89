// The picture editor in Japanese (docs/design.md#writing-and-acting).
import type { imgeditEn } from './strings-imgedit-en.ts';

export const imgeditJa: Record<keyof typeof imgeditEn, string> = {
  'imgedit.open': '編集',
  'imgedit.openLabel': '{name}を編集',
  'imgedit.title': '画像を編集',
  'imgedit.done': '完了',
  'imgedit.cancel': 'キャンセル',
  'imgedit.saving': '保存中…',
  'imgedit.turn': '左に回転',
  'imgedit.flip': '左右反転',
  'imgedit.reset': 'リセット',
  'imgedit.shape': '切り抜きの形',
  'imgedit.free': '自由',
  'imgedit.original': '元の比率',
  'imgedit.square': '正方形',
  'imgedit.portrait': '縦4:5',
  'imgedit.wide': '横16:9',
  'imgedit.crop': '切り抜き範囲。矢印キーで移動、Shiftと矢印キーで大きさを変えます。',
  'imgedit.size': '{w} × {h}',
  'imgedit.openFailed': 'この画像は編集用に開けませんでした。選んだままアップロードします。',
  'imgedit.saveFailed': '編集した画像を作成できませんでした。元の画像はそのままです。',
  'upload.placeLeft': '位置情報なし',
  'upload.placeLeftHint':
    'この写真の撮影場所はアップロードに含めません。この端末のファイルはそのままです。',
};
