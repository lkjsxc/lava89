// A note's language told by its letters alone: scripts that belong to one language.
const count = (text: string, re: RegExp): number => text.match(re)?.length ?? 0;
const OWN: readonly [string, RegExp][] = [
  ['ko', /[가-힯ᄀ-ᇿ]/g],
  ['th', /\p{Script=Thai}/gu],
  ['el', /\p{Script=Greek}/gu],
  ['he', /\p{Script=Hebrew}/gu],
  ['hi', /\p{Script=Devanagari}/gu],
];
// Characters written one way in Taiwan and Hong Kong and another on the mainland, common ones, in the same order.
const TRADITIONAL =
  /[這個們來時說對會為學國過還開關點現實發經當應該麼樣變讓認識書電話問題覺後從見長門車東馬風飛錢選產業與務員動華萬號臺區報導總統]/g;
const SIMPLIFIED =
  /[这个们来时说对会为学国过还开关点现实发经当应该么样变让认识书电话问题觉后从见长门车东马风飞钱选产业与务员动华万号台区报导总统]/g;

/** Chinese as its readers write it: "zh-Hant" when more of its letters are traditional than simplified, else "zh".
 *  Each has its own model, and either reads the other badly. */
export const chinese = (text: string): string =>
  count(text, TRADITIONAL) > count(text, SIMPLIFIED) ? 'zh-Hant' : 'zh';

/** Kana is Japanese, Han without kana Chinese, and hangul, Thai, Greek, Hebrew and Devanagari their own languages.
 *  A letter of these says about as much as three of an alphabet, so an English note that quotes one word stays
 *  English. Latin, Cyrillic and Arabic letters are shared by many languages: undefined. */
export function scriptLanguage(text: string): string | undefined {
  const shared = count(text, /[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Arabic}]/gu);
  const kana = count(text, /[ぁ-ゖァ-ヺｦ-ﾟ]/g);
  const han = count(text, /\p{Script=Han}/gu);
  const cjk = kana + han;
  // A Chinese note may borrow a の; Japanese is never that thin in kana.
  let [best, tag] = [cjk, kana * 10 > han ? 'ja' : chinese(text)];
  for (const [own, re] of OWN) {
    const n = count(text, re);
    if (n > best) [best, tag] = [n, own];
  }
  return best > 0 && best * 3 >= shared ? tag : undefined;
}
