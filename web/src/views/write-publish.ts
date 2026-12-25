// Publishing from the Write tab (docs/articles.md): one kind 30023 event per press, with its steps said in one line
// under the bar. The text stays in the editor whatever happens; an edit keeps its `d` tag and first date.
import type { Delivery, Draft } from '../engine/protocol.ts';
import { h, replaceChildren } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { failureText } from './can.ts';
import type { ViewEnv } from './registry.ts';
import { type ArticleDraft, contentOf, recordSending, topicsOf } from './write-store.ts';

export type PublishOutcome = { readonly id?: string; readonly publishedAt: number };

export function articleDraft(d: ArticleDraft, publishedAt: number): Draft {
  return {
    text: d.body,
    longForm: {
      identifier: d.identifier,
      title: d.title.trim(),
      summary: d.summary.trim() || undefined,
      image: d.image.trim() || undefined,
      publishedAt,
      topics: topicsOf(d.topics),
    },
  };
}

/** Runs one publication and keeps `line` saying where it is. Resolves once a relay accepted it (or it failed). */
export function publishArticle(
  env: ViewEnv,
  as: string,
  d: ArticleDraft,
  line: HTMLElement,
  signal: AbortSignal,
  retry: () => void,
): Promise<PublishOutcome | undefined> {
  // The first publication's date is fixed here, to the second, so a later edit can send the same one.
  // One that may already be out keeps the date it was sent with.
  const publishedAt =
    d.publishedAt ?? d.sending?.publishedAt ?? Math.floor(Date.now() / 1000) * 1000;
  const update = d.published !== undefined;
  const say = (text: string, tone = '', ...more: (HTMLElement | null)[]): void => {
    if (signal.aborted) return;
    line.dataset.tone = tone;
    replaceChildren(line, h('span', {}, text), ...more);
  };
  say(t('write.signing'));
  let id: string | undefined;
  let accepted = 0;
  let settled = false;
  // A closed editor still learns whether a relay took the article; then its updates end.
  const watch = new AbortController();
  signal.addEventListener('abort', () => settled && watch.abort(), { once: true });
  return new Promise((done) => {
    const finish = (outcome: PublishOutcome | undefined): void => {
      if (settled) return;
      settled = true;
      if (signal.aborted) watch.abort();
      done(outcome);
    };
    const open = (): HTMLElement | null =>
      id
        ? h(
            'button',
            {
              class: 'lnk',
              onclick: () => id && env.open('thread', { id, title: d.title.trim() }),
            },
            t('write.open'),
          )
        : null;
    const delivered = (relays: readonly Delivery[]): void => {
      accepted = relays.filter((r) => r.state === 'ok').length;
      if (!accepted && relays.length && relays.every((r) => r.state !== 'pending')) {
        const said = relays.find((r) => r.message)?.message;
        say(
          t('write.failed', {
            reason: said ? t('fail.relaySaid', { said }) : t('error.rejected'),
          }),
          'bad',
          h('button', { class: 'lnk', onclick: retry }, t('write.retry')),
        );
        return finish(undefined);
      }
      if (!accepted) return say(t('write.sending'));
      say(t(update ? 'write.updated' : 'write.published', { n: accepted }), 'ok', open());
      finish({ id, publishedAt });
    };
    void env.engine
      .act(
        { a: 'publish', as, what: { k: 'note', draft: articleDraft(d, publishedAt) } },
        {
          deliverySignal: watch.signal,
          signed(signed) {
            id = signed;
            recordSending(d.id, { id, as, publishedAt, published: contentOf(d) });
            if (!accepted) say(t('write.sending'));
          },
          delivery: delivered,
        },
      )
      .then((r) => {
        if (r.ok) {
          if (accepted) finish({ id, publishedAt });
          return;
        }
        const reason = failureText(r.error);
        say(
          t('write.failed', { reason }),
          'bad',
          h('button', { class: 'lnk', onclick: retry }, t('write.retry')),
        );
        finish(undefined);
      });
  });
}

/** Whether the press can publish: a title and a body. Otherwise which field lacks what. */
export const missing = (d: ArticleDraft): 'title' | 'body' | undefined =>
  !d.title.trim() ? 'title' : !d.body.trim() ? 'body' : undefined;

/** Update is offered only while the text differs from what was published. */
export const changed = (d: ArticleDraft): boolean =>
  d.published === undefined || d.published !== contentOf(d);
