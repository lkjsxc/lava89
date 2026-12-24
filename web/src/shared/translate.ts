// On-device translation uses the browser's APIs or explicitly installed Bergamot models.
import { chinese, scriptLanguage } from './note-script.ts';
import { offlineTranslation } from './offline-translator.ts';
import { withoutBold } from './translation-keep.ts';
import { modelTag, offlineRoute, offlineSources } from './translation-pairs.ts';
import type { DownloadPlan } from './translation-worker-protocol.ts';

/** What a translation came to. `from` is a BCP 47 primary tag. `consent`: the downloadable model is needed and
 *  `plan.downloadBytes` are still to fetch; nothing is fetched until the reader agrees. `failed` with `download`
 *  failed while fetching an agreed model. */
export type Translated =
  | {
      readonly k: 'done';
      readonly from: string;
      readonly text: string;
      readonly viaEnglish?: boolean;
    }
  | { readonly k: 'same'; readonly from: string }
  | { readonly k: 'unknown' }
  | { readonly k: 'unsupported' }
  | { readonly k: 'pair'; readonly from: string }
  | { readonly k: 'consent'; readonly from: string; readonly plan: DownloadPlan }
  | { readonly k: 'too-long' }
  | { readonly k: 'cancelled' }
  | { readonly k: 'failed'; readonly download?: boolean };

export type TranslateOptions = {
  /** The reader's choice of the note's language; without it the language is detected. */
  readonly from?: string;
  /** The reader agreed to download the model this translation needs. */
  readonly allowDownload?: boolean;
  readonly signal?: AbortSignal;
  /** A model being prepared: the share done, 0 to 1, and its whole size in bytes when known. */
  readonly progress?: (share: number, bytes?: number) => void;
};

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

/** A browser that cannot fetch its own models can leave these calls unanswered for good (headless Chromium 158 does), and
 *  lava89 has models of its own: an answer about a model waits this long, a model being made this long without progress. */
const ANSWER_MS = 3_000;
const STALL_MS = 20_000;
const UNANSWERED = new Error('no answer');
/** `work`, or a rejection once `ms` pass without an answer; `beat` starts the wait again. */
function within<T>(ms: number, work: Promise<T>, beat?: (again: () => void) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout>;
    const again = (): void => {
      clearTimeout(timer);
      timer = setTimeout(() => reject(UNANSWERED), ms);
    };
    again();
    beat?.(again);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

let detector: ReturnType<DetectorApi['create']> | undefined;
/** The note's language: the browser's detector when it is sure enough, else lava89's own in the translation Worker, else
 *  what the letters alone say. */
export async function detectLanguage(text: string): Promise<string | undefined> {
  const d = api<DetectorApi>('LanguageDetector');
  if (d) {
    try {
      if ((await within(ANSWER_MS, d.availability())) !== 'unavailable') {
        detector ??= d.create();
        const best = (
          await within(
            ANSWER_MS,
            detector.then((x) => x.detect(text)),
          )
        )[0];
        // Below half the detector is guessing; "und" is its own word for not knowing.
        if (best && best.confidence >= 0.5 && best.detectedLanguage !== 'und')
          return primary(best.detectedLanguage) === 'zh'
            ? chinese(text)
            : primary(best.detectedLanguage);
      }
    } catch {
      detector = undefined;
    }
  }
  if (offlineTranslation.enabled()) return offlineTranslation.language(text);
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
  let beat = (): void => {};
  const create = t.create({
    sourceLanguage: from,
    targetLanguage: to,
    monitor: (m) =>
      m.addEventListener('downloadprogress', (e) => {
        beat();
        progress(e.loaded);
      }),
  });
  const made = within(STALL_MS, create, (again) => (beat = again));
  sessions.set(key, made);
  made.catch(() => sessions.delete(key));
  for (const [old, s] of sessions) {
    if (sessions.size <= SESSION_LIMIT) break;
    sessions.delete(old);
    void s.then((x) => x.destroy?.()).catch(() => {});
  }
  return made;
}

const resultKey = (text: string, to: string, from = ''): string => `${from}>${to}\n${text}`;

/** A translation already made for this text, if any; drawing a remounted note uses it without waiting. */
export const translatedBefore = (text: string, to: string, from?: string): Translated | undefined =>
  results.get(resultKey(text, to, from));

/** Translates `text` into `to` (the interface language): the browser's Translator first, else the downloadable
 *  models, which are only fetched with `allowDownload`. */
export async function translateText(
  text: string,
  to: string,
  options: TranslateOptions = {},
): Promise<Translated> {
  const key = resultKey(text, to, options.from);
  const known = results.get(key);
  if (known) return known;
  const t = api<TranslatorApi>('Translator');
  if (!t && !offlineTranslation.enabled()) return { k: 'unsupported' };
  const from = options.from ? modelTag(options.from) : await detectLanguage(text);
  if (!from) return { k: 'unknown' };
  if (from === modelTag(to)) return { k: 'same', from };
  const words = withoutBold(text);
  const offline = async (fallback: Translated): Promise<Translated> => {
    if (!offlineTranslation.enabled()) return fallback;
    const r = await offlineTranslation.translate(words, from, to, {
      allowDownload: options.allowDownload,
      signal: options.signal,
      onProgress: (loaded, total) => options.progress?.(total ? loaded / total : 0, total),
    });
    if (r.k === 'done')
      return remember(key, {
        k: 'done',
        from,
        text: r.text,
        viaEnglish: (offlineRoute(from, to)?.length ?? 0) > 1,
      });
    if (r.k === 'consent') return { k: 'consent', from, plan: r.plan };
    if (r.k === 'unsupported') return fallback;
    if (r.k === 'too-long' || r.k === 'cancelled') return { k: r.k };
    return { k: 'failed', download: options.allowDownload === true };
  };
  if (!t) return offline({ k: 'pair', from });
  try {
    const can = await within(
      ANSWER_MS,
      t.availability({ sourceLanguage: from, targetLanguage: to }),
    );
    if (can === 'unavailable') return offline({ k: 'pair', from });
    const s = await session(t, from, to, (share) => options.progress?.(share));
    return remember(key, { k: 'done', from, text: await s.translate(words) });
  } catch (error) {
    return error === UNANSWERED ? offline({ k: 'failed' }) : { k: 'failed' };
  }
}

// The browser's Translator cannot list its languages; these are the ones most written on Nostr.
const COMMON = ['en', 'ja', ...offlineSources('en')];
/** Languages the reader can name as a note's language, when detection failed or guessed one that cannot be
 *  translated: those this device can translate into `to`, without `to` itself and the language already tried. */
export function sourceChoices(to: string, tried?: string): string[] {
  const offline = offlineTranslation.enabled() ? offlineSources(to) : [];
  const browser = api<TranslatorApi>('Translator') ? COMMON : [];
  return [...new Set([...offline, ...browser])].filter((l) => l !== modelTag(to) && l !== tried);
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
