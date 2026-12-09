// On-device translation uses the browser's APIs or explicitly installed Bergamot models.
import { offlineTranslation } from './offline-translator.ts';

/** What a translation came to. `from` is a BCP 47 primary tag. */
export type Translated =
  | { readonly k: 'done'; readonly from: string; readonly text: string }
  | { readonly k: 'same'; readonly from: string }
  | { readonly k: 'unknown' }
  | { readonly k: 'unsupported' }
  | { readonly k: 'pair'; readonly from: string }
  | { readonly k: 'failed' };

type Monitor = {
  addEventListener(type: 'downloadprogress', f: (e: { loaded: number }) => void): void;
};
type TranslatorApi = {
  availability(o: { sourceLanguage: string; targetLanguage: string }): Promise<string>;
  create(o: {
    sourceLanguage: string;
    targetLanguage: string;
    monitor?: (m: Monitor) => void;
  }): Promise<{ translate(text: string): Promise<string>; destroy?(): void }>;
};
type DetectorApi = {
  availability(): Promise<string>;
  create(): Promise<{
    detect(text: string): Promise<{ detectedLanguage: string; confidence: number }[]>;
  }>;
};
type Session = Awaited<ReturnType<TranslatorApi['create']>>;

const api = <T>(name: string): T | undefined =>
  (globalThis as unknown as Record<string, T | undefined>)[name];
const primary = (tag: string): string => tag.toLowerCase().split(/[-_]/)[0] ?? '';

/** A script check for when no detector answers: kana is Japanese, hangul Korean, Han alone Chinese. Latin and
 * the rest are shared by too many languages to name one. */
export function scriptLanguage(text: string): string | undefined {
  if (/[぀-ヿ]/.test(text)) return 'ja';
  if (/[가-힯ᄀ-ᇿ]/.test(text)) return 'ko';
  if (/\p{Script=Han}/u.test(text)) return 'zh';
  return undefined;
}

let detector: ReturnType<DetectorApi['create']> | undefined;
/** The note's language: the browser's detector when it is sure enough, else the script check. */
export async function detectLanguage(text: string): Promise<string | undefined> {
  const d = api<DetectorApi>('LanguageDetector');
  if (d) {
    try {
      if ((await d.availability()) !== 'unavailable') {
        detector ??= d.create();
        const best = (await (await detector).detect(text))[0];
        // Below half the detector is guessing; "und" is its own word for not knowing.
        if (best && best.confidence >= 0.5 && best.detectedLanguage !== 'und')
          return primary(best.detectedLanguage);
      }
    } catch {
      detector = undefined;
    }
  }
  return scriptLanguage(text);
}

// A translator holds its model in memory; a few pairs at once is plenty for reading a timeline.
const SESSION_LIMIT = 4;
const sessions = new Map<string, Promise<Session>>();
// Finished translations, so a note scrolled back into view does not translate again. Oldest dropped first.
const RESULT_LIMIT = 200;
const results = new Map<string, Translated>();

function remember(key: string, value: Translated): Translated {
  if (value.k === 'done') {
    results.delete(key);
    results.set(key, value);
    for (const old of results.keys()) {
      if (results.size <= RESULT_LIMIT) break;
      results.delete(old);
    }
  }
  return value;
}

function session(t: TranslatorApi, from: string, to: string, progress: (n: number) => void) {
  const key = `${from}>${to}`;
  const held = sessions.get(key);
  if (held) {
    sessions.delete(key);
    sessions.set(key, held);
    return held;
  }
  const made = t.create({
    sourceLanguage: from,
    targetLanguage: to,
    monitor: (m) => m.addEventListener('downloadprogress', (e) => progress(e.loaded)),
  });
  sessions.set(key, made);
  made.catch(() => sessions.delete(key));
  for (const [old, s] of sessions) {
    if (sessions.size <= SESSION_LIMIT) break;
    sessions.delete(old);
    void s.then((x) => x.destroy?.()).catch(() => {});
  }
  return made;
}

/** A translation already made for this text, if any; drawing a remounted note uses it without waiting. */
export const translatedBefore = (text: string, to: string): Translated | undefined =>
  results.get(`${to}\n${text}`);

/** Translates `text` into `to` (the interface language). `progress` hears a model download, 0 to 1. */
export async function translateText(
  text: string,
  to: string,
  progress: (loaded: number) => void = () => {},
): Promise<Translated> {
  const key = `${to}\n${text}`;
  const known = results.get(key);
  if (known) return known;
  const t = api<TranslatorApi>('Translator');
  if (!t && !offlineTranslation.enabled()) return { k: 'unsupported' };
  const from = await detectLanguage(text);
  if (!from) return { k: 'unknown' };
  if (from === primary(to)) return { k: 'same', from };
  const offline = async (fallback: Translated): Promise<Translated> => {
    if (!offlineTranslation.enabled()) return fallback;
    const result = await offlineTranslation.translate(text, from, to);
    if (result.k === 'done') return remember(key, { k: 'done', from, text: result.text });
    return result.k === 'failed' ? { k: 'failed' } : fallback;
  };
  if (!t) return offline({ k: 'unsupported' });
  try {
    const can = await t.availability({ sourceLanguage: from, targetLanguage: to });
    if (can === 'unavailable') return offline({ k: 'pair', from });
    const s = await session(t, from, to, progress);
    return remember(key, { k: 'done', from, text: await s.translate(text) });
  } catch {
    return { k: 'failed' };
  }
}

/** A language's name in the interface language ("Japanese", 「日本語」), or its tag when the browser has none. */
export function languageName(tag: string, lang: string): string {
  try {
    return new Intl.DisplayNames([lang], { type: 'language' }).of(tag) ?? tag;
  } catch {
    return tag;
  }
}

/** Tests only: forget sessions, results and the detector. */
export function resetTranslation(): void {
  sessions.clear();
  results.clear();
  detector = undefined;
}
