// Article drafts kept on this device (docs/articles.md): one stored list under `lkjstr:articles`, at most 40, the
// most recently edited first. A Write tab keeps the id of the draft it holds, so a reload brings the same text back.
import { kv } from '../shared/storage.ts';

export type ArticleDraft = {
  readonly id: string;
  /** The account it was written as, when known. */
  readonly as?: string;
  /** The `d` tag: made once per draft, kept by edits of a published article. */
  readonly identifier: string;
  readonly title: string;
  readonly summary: string;
  readonly image: string;
  readonly topics: string;
  readonly body: string;
  /** Kept from the first publication. */
  readonly publishedAt?: number;
  /** What was last published from this draft (or what Edit started from): Update is offered once it differs. */
  readonly published?: string;
  readonly updatedAt: number;
};

const KEY = 'articles';
const MAX = 40;

const valid = (d: unknown): d is ArticleDraft =>
  typeof d === 'object' &&
  d !== null &&
  typeof (d as ArticleDraft).id === 'string' &&
  typeof (d as ArticleDraft).identifier === 'string' &&
  typeof (d as ArticleDraft).body === 'string';

export function listDrafts(): ArticleDraft[] {
  const value = kv.get(KEY);
  const list = Array.isArray(value) ? value.filter(valid) : [];
  return list.sort((a, b) => b.updatedAt - a.updatedAt);
}

export const getDraft = (id: string): ArticleDraft | undefined =>
  listDrafts().find((d) => d.id === id);

export function putDraft(draft: ArticleDraft): void {
  const rest = listDrafts().filter((d) => d.id !== draft.id);
  kv.set(KEY, [draft, ...rest].slice(0, MAX));
}

export function removeDraft(id: string): ArticleDraft | undefined {
  const all = listDrafts();
  const gone = all.find((d) => d.id === id);
  if (gone)
    kv.set(
      KEY,
      all.filter((d) => d.id !== id),
    );
  return gone;
}

/** A publication that settled after its editor closed: the kept draft takes it, with what was typed since. */
export function recordPublished(
  id: string,
  { as, ...record }: Required<Pick<ArticleDraft, 'as' | 'publishedAt' | 'published'>>,
): void {
  const kept = getDraft(id);
  if (kept) putDraft({ ...kept, ...record, as: kept.as ?? as });
}

/** An editor opened before that publication settled holds an older copy: it takes the kept record too. */
export function withPublished(d: ArticleDraft): ArticleDraft {
  const kept = d.published === undefined ? getDraft(d.id) : undefined;
  if (kept?.published === undefined) return d;
  return { ...d, as: kept.as, publishedAt: kept.publishedAt, published: kept.published };
}

/** What publishing sends, as one string: equal means nothing changed since. */
export const contentOf = (d: ArticleDraft): string =>
  JSON.stringify([d.title, d.summary, d.image, d.topics, d.body]);

/** An empty draft has nothing worth keeping. */
export const isEmpty = (d: ArticleDraft): boolean =>
  !d.title.trim() && !d.summary.trim() && !d.image.trim() && !d.topics.trim() && !d.body.trim();

/** A new `d` tag: the date and a few random letters, short enough to read in an address. */
export function newIdentifier(now = Date.now()): string {
  const d = new Date(now);
  const p = (n: number): string => String(n).padStart(2, '0');
  const rand = Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) =>
    'abcdefghijkmnpqrstuvwxyz23456789'.charAt(b % 32),
  ).join('');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${rand}`;
}

export function newDraft(as: string | undefined, from?: Partial<ArticleDraft>): ArticleDraft {
  return {
    id: `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    as,
    identifier: newIdentifier(),
    title: '',
    summary: '',
    image: '',
    topics: '',
    body: '',
    updatedAt: Date.now(),
    ...from,
  };
}

/** Topics as typed ("nostr, writing #lava89") into `t` tags: no #, no repeats, at most 12. */
export const topicsOf = (typed: string): string[] =>
  [
    ...new Set(
      typed
        .split(/[\s,、，]+/)
        .map((w) => w.replace(/^#+/, '').trim())
        .filter(Boolean),
    ),
  ].slice(0, 12);
