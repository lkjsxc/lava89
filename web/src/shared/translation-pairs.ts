// Which directions the downloadable models cover. The app needs only this; the files themselves are named in
// translation-models.ts, which only the Worker loads.

/** Languages with a model into English: Japanese and those at least five people wrote notes in, in a sample of 56,545
 *  public notes from seven relays over a week (2026-12-23), most people first. */
export const offlineLanguages = [
  'ja',
  'es',
  'pt',
  'de',
  'fr',
  'zh',
  'zh-Hant',
  'it',
  'ru',
  'th',
  'pl',
  'ko',
  'nl',
  'cs',
  'fi',
  'tr',
  'ar',
  'vi',
  'ro',
  'id',
  'sv',
  'uk',
] as const;
export type OfflineLanguage = (typeof offlineLanguages)[number];
export type OfflinePair = `${OfflineLanguage}>en` | 'en>ja';
export const offlinePairs: readonly OfflinePair[] = [
  'en>ja',
  ...offlineLanguages.map((from) => `${from}>en` as const),
];

declare const __OFFLINE_TRANSLATION_ASSET_BASE__: string;
export const modelBase =
  (typeof __OFFLINE_TRANSLATION_ASSET_BASE__ === 'string' && __OFFLINE_TRANSLATION_ASSET_BASE__) ||
  'https://firefox-settings-attachments.cdn.mozilla.net';
/** Whether the models come from Mozilla's servers or from lava89's own site (a same-origin build). */
export const modelsFromMozilla = !modelBase.startsWith('/');

/** The tag a model goes by: "pt-BR" is "pt"; traditional Chinese keeps its script, having its own model. */
export function modelTag(tag: string): string {
  const [primary = '', ...rest] = tag.toLowerCase().split(/[-_]/);
  return primary === 'zh' && rest.some((part) => ['hant', 'tw', 'hk', 'mo'].includes(part))
    ? 'zh-Hant'
    : primary;
}

/** The models that take a note from one language to another, in order: one, or two through English. Mozilla has no
 *  model between two languages other than English. Undefined when a step has none. */
export function offlineRoute(from: string, to: string): OfflinePair[] | undefined {
  const [source, target] = [modelTag(from), modelTag(to)];
  if (source === target) return undefined;
  const steps = [
    ...(source === 'en' ? [] : [`${source}>en`]),
    ...(target === 'en' ? [] : [`en>${target}`]),
  ];
  const known = steps.filter((step): step is OfflinePair =>
    (offlinePairs as readonly string[]).includes(step),
  );
  return known.length === steps.length ? known : undefined;
}

/** Languages the downloadable models translate into `to`. */
export const offlineSources = (to: string): string[] =>
  ['en', ...offlineLanguages].filter((from) => offlineRoute(from, to));
