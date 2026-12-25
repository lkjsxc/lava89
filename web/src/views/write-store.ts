// Article drafts kept on this device (docs/articles.md): one stored list under `lkjstr:articles`, at most 40, the
// most recently edited first. A Write tab keeps the id of the draft it holds, so a reload brings the same text back.
import { createSignal } from '../shared/signal.ts';
import { kv } from '../shared/storage.ts';

/** A signed version no relay has answered for yet, as this page or an earlier one sent it. */
export type Sending = Required<Pick<ArticleDraft, 'as' | 'publishedAt' | 'published'>> & {
  readonly id: string;
};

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
  /** Kept until a relay is known to have it, so a page closed too early can still find out (write-sending.ts). */
  readonly sending?: Sending;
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

/** Counts publications recorded on kept drafts, for whatever shows one. */
export const recorded = createSignal(0);

export function recordSending(draft: string, sending: Sending): void {
  const kept = getDraft(draft);
  if (kept) putDraft({ ...kept, sending });
}

/** A relay has it: the kept draft takes the record, with what was typed since. A newer sending stays open. */
export function recordPublished(
  id: string,
  { as, ...record }: Required<Pick<ArticleDraft, 'as' | 'publishedAt' | 'published'>>,
): void {
  const kept = getDraft(id);
  if (!kept) return;
  const sending = kept.sending?.published === record.published ? undefined : kept.sending;
  putDraft({ ...kept, ...record, sending, as: kept.as ?? as });
  recorded.set(recorded.get() + 1);
}

/** An editor may hold an older copy than the store: the kept draft always knows best what was sent. */
export function withPublished(d: ArticleDraft): ArticleDraft {
  const kept = getDraft(d.id);
  if (!kept) return d;
  const { publishedAt, published, sending } = kept;
  return { ...d, as: kept.as ?? d.as, publishedAt, published, sending };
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
