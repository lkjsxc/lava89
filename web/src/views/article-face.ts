// NIP-23 articles (docs/articles.md): the card a list draws in a note row, and the page a thread draws for its
// focus. Both read the engine's parsed `NoteRow.article`; nothing here parses Markdown.
import type { AddressQuote, Article, Author, NoteRow } from '../engine/protocol.ts';
import { dayOf } from '../shared/format.ts';
import { type Child, h } from '../shared/h.ts';
import { getLang, t } from '../shared/i18n.ts';
import { cachedImage } from '../shared/media-source.ts';
import { blocks, opening } from './article-blocks.ts';
import { coverBox } from './note-media.ts';
import { how, plainName } from './parts.ts';
import type { ViewEnv } from './registry.ts';
import { createPress } from './row-pointer.ts';

const DAY = 86_400_000;
export const articleCount = (n: number): string =>
  t('article.chars', { n: n.toLocaleString(getLang() === 'ja' ? 'ja-JP' : 'en-US') });

export const articleTitle = (a: Article): string => a.title.trim();

/** "3,214 characters · #a #b" (with "Draft" first on one's own draft): the faint foot of a card. The cover and
 * title already say it is an article; no kind word (owner, 2026-12-03 04:59 JST). */
function foot(a: Article, env: ViewEnv, max: number): HTMLElement {
  const topics = a.topics.slice(0, max).map((tag) =>
    h(
      'button',
      {
        class: 'lnk atopic',
        onclick: (e: Event) => {
          e.stopPropagation();
          env.open('hashtag', { tag }, how(e as MouseEvent));
        },
      },
      `#${tag}`,
    ),
  );
  return h(
    'div',
    { class: 'afoot' },
    a.draft ? h('span', {}, t('article.draft')) : null,
    h('span', {}, articleCount(a.chars)),
    topics.length ? h('span', { class: 'atopics' }, topics) : null,
  );
}

function titleOf(text: string, tag: 'div' | 'h1'): HTMLElement {
  return h(
    tag,
    { class: text ? 'atitle' : 'atitle untitled', title: tag === 'div' ? text : null },
    text || t('article.untitled'),
  );
}

/** The body of an article's row in a list: one press target that opens the article. */
export function articleCard(a: Article, env: ViewEnv, open: (e: MouseEvent) => void): HTMLElement {
  return cardPress(
    h(
      'div',
      { class: 'acard', role: 'link', tabindex: '0' },
      a.image ? coverBox(a.image, env, articleTitle(a), t('write.cover.alt')) : null,
      h(
        'div',
        { class: 'acard-text' },
        titleOf(articleTitle(a), 'div'),
        summary(lede(a)),
        foot(a, env, 3),
      ),
    ),
    open,
  );
}

/** The summary, else the opening words; never a second copy of the title above it. */
function lede(a: Article): string {
  const text = a.summary?.trim() || opening(a.blocks) || '';
  return text === articleTitle(a).trim() ? '' : text;
}

const summary = (text?: string): HTMLElement | null =>
  text ? h('div', { class: 'asum' }, text) : null;

function cardPress(card: HTMLElement, open: (e: MouseEvent) => void): HTMLElement {
  const press = createPress(card, open);
  card.addEventListener('click', (e) => {
    if ((e.target as Element).closest('button, a')) return;
    e.stopPropagation();
    press(e);
  });
  card.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.target !== card) return;
    e.preventDefault();
    open(new MouseEvent('click', { shiftKey: e.shiftKey }));
  });
  return card;
}

function quoteCover(url?: string): HTMLCanvasElement | null {
  const source = url && cachedImage(url);
  if (!source) return null;
  const w = Math.min(source.naturalWidth, source.naturalHeight * 2);
  const height = Math.min(240, Math.max(1, Math.floor(w / 2)));
  const canvas = h('canvas', {
    class: 'aqcover',
    width: height * 2,
    height,
    'aria-hidden': 'true',
  });
  canvas
    .getContext('2d')
    ?.drawImage(
      source,
      (source.naturalWidth - w) / 2,
      (source.naturalHeight - w / 2) / 2,
      w,
      w / 2,
      0,
      0,
      height * 2,
      height,
    );
  return canvas;
}

export function quotedArticleCard(
  address: AddressQuote,
  author: Author,
  open: (e: MouseEvent) => void,
): HTMLElement {
  return cardPress(
    h(
      'div',
      {
        class: 'quote acard aqcard',
        role: 'link',
        tabindex: '0',
        title: `nostr:${address.bech32}`,
      },
      quoteCover(address.image),
      h(
        'div',
        { class: 'acard-text' },
        titleOf(address.title?.trim() ?? '', 'div'),
        summary(address.summary),
        h('div', { class: 'afoot' }, plainName(author)),
      ),
    ),
    open,
  );
}

const date = dayOf;

/** The faint line under the byline: first publication, a later update, the character count; Edit on one's own. */
export function articleMeta(row: NoteRow, a: Article, env: ViewEnv): HTMLElement {
  const first = a.publishedAt ?? row.at;
  const parts: Child[] = [h('span', {}, t('article.published', { date: date(first) }))];
  if (row.at - first >= DAY)
    parts.push(h('span', {}, t('article.updated', { date: date(row.at) })));
  parts.push(h('span', {}, articleCount(a.chars)));
  if (row.mine.own && a.source !== undefined)
    parts.push(
      h(
        'button',
        {
          class: 'lnk aedit',
          onclick: (e: Event) => {
            e.stopPropagation();
            env.open(
              'articles',
              {
                place: 'write',
                edit: {
                  as: row.author.pubkey,
                  identifier: a.identifier,
                  title: a.title,
                  summary: a.summary,
                  image: a.image,
                  topics: a.topics,
                  publishedAt: a.publishedAt ?? row.at,
                  source: a.source,
                },
              },
              how(e as MouseEvent),
            );
          },
        },
        t('article.edit'),
      ),
    );
  return h('div', { class: 'ameta' }, parts);
}

/** What a thread draws above the byline: cover, title and lede. */
export function articleTop(a: Article, env: ViewEnv): HTMLElement {
  return h(
    'header',
    { class: 'atop' },
    a.image ? coverBox(a.image, env, articleTitle(a), t('write.cover.alt')) : null,
    titleOf(articleTitle(a), 'h1'),
    a.summary?.trim() ? h('p', { class: 'alede' }, a.summary.trim()) : null,
  );
}

/** What a thread draws under the byline: topics, then the body. */
export function articleBody(row: NoteRow, a: Article, env: ViewEnv): HTMLElement {
  const topics = a.topics.length
    ? h(
        'div',
        { class: 'atags' },
        a.topics.map((tag) =>
          h(
            'button',
            {
              class: 'chip',
              onclick: (e: Event) => {
                e.stopPropagation();
                env.open('hashtag', { tag }, how(e as MouseEvent));
              },
            },
            `#${tag}`,
          ),
        ),
      )
    : null;
  return h(
    'div',
    { class: 'abody' },
    topics,
    h('div', { class: 'aprose' }, blocks(a.blocks, { env, title: articleTitle(a), id: row.id })),
  );
}
