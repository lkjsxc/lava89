// The body of an article as the engine parsed it (docs/articles.md): typed blocks drawn with h(), never HTML.
// Inline parts are note segments, so links, mentions, hashtags, custom emoji and nostr: references behave as they
// do in a note; text may carry emphasis, strong, strike or code.
import type { ArticleBlock, Segment } from '../engine/protocol.ts';
import { type Child, h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { referenceText } from '../shared/reference-label.ts';
import { mediaGrid } from './note-media.ts';
import { segments } from './parts.ts';
import { embedReferences } from './reference-cards.ts';
import type { ViewEnv } from './registry.ts';

export type BlockContext = { readonly env: ViewEnv; readonly title: string; readonly id?: string };

function styled(s: Segment, env: ViewEnv): Child {
  const [drawn] = segments([s], env);
  if (s.k !== 'text') return drawn ?? null;
  let out: Child = drawn ?? null;
  if (s.code) return h('code', { class: 'acode' }, s.text);
  if (s.strike) out = h('s', {}, out);
  if (s.mark === 1 || s.mark === 3) out = h('em', {}, out);
  if (s.mark === 2 || s.mark === 3) out = h('strong', {}, out);
  return out;
}

export const inline = (list: readonly Segment[], env: ViewEnv): Child[] =>
  list.map((s) => styled(s, env));

const cellStyle = (align: 'left' | 'center' | 'right' | null | undefined): string | null =>
  align ? `text-align:${align}` : null;

function block(b: ArticleBlock, c: BlockContext): Child {
  const { env } = c;
  switch (b.k) {
    case 'heading': {
      // The article's title is the page's h1, so the body's headings start one level below it.
      const tag = `h${Math.min(6, b.level + 1)}` as 'h2';
      return h(tag, { class: `ah ah${b.level}` }, inline(b.inline, env));
    }
    case 'paragraph': {
      // A post named on its own line is the card in place of the line; one in a sentence stays a short link and
      // its card follows the paragraph.
      const embedded = embedReferences(b.inline, env, c.id ?? c.title);
      return [
        embedded.inline.length ? h('p', {}, inline(embedded.inline, env)) : null,
        embedded.cards,
      ];
    }
    case 'quote':
      return h('blockquote', {}, blocks(b.blocks, c));
    case 'list': {
      const items = b.items.map((item, i) => {
        const check = b.checks?.[i];
        const mark =
          check === true || check === false
            ? h(
                'span',
                {
                  class: check ? 'acheck on' : 'acheck',
                  role: 'img',
                  'aria-label': t(check ? 'article.task.done' : 'article.task.open'),
                },
                check ? '✓' : '',
              )
            : null;
        return h('li', { class: mark ? 'atask' : null }, mark, blocks(item, c));
      });
      return b.ordered
        ? h('ol', { start: b.start && b.start !== 1 ? String(b.start) : null }, items)
        : h('ul', {}, items);
    }
    case 'code':
      return h(
        'div',
        { class: 'apre' },
        b.lang ? h('span', { class: 'alang' }, b.lang) : null,
        h('pre', { tabindex: '0' }, h('code', {}, b.text)),
      );
    case 'media':
      return h('div', { class: 'amedia' }, mediaGrid([b.media], env, c.title, c.id));
    case 'rule':
      return h('hr', {});
    case 'table':
      return h(
        'div',
        { class: 'atable', tabindex: '0' },
        h(
          'table',
          {},
          h(
            'thead',
            {},
            h(
              'tr',
              {},
              b.head.map((cell, i) => h('th', { style: cellStyle(b.align[i]) }, inline(cell, env))),
            ),
          ),
          h(
            'tbody',
            {},
            b.rows.map((row) =>
              h(
                'tr',
                {},
                row.map((cell, i) => h('td', { style: cellStyle(b.align[i]) }, inline(cell, env))),
              ),
            ),
          ),
        ),
      );
  }
}

export const blocks = (list: readonly ArticleBlock[], c: BlockContext): Child[] =>
  list.map((b) => block(b, c));

/** The plain words of the first paragraph: a card's text when the article has no summary. */
export function opening(list: readonly ArticleBlock[], max = 280): string {
  for (const b of list) {
    if (b.k !== 'paragraph') continue;
    const text = b.inline
      .map((s) =>
        s.k === 'text'
          ? s.text
          : s.k === 'ref'
            ? referenceText(s)
            : s.k === 'link'
              ? s.text
              : s.k === 'mention'
                ? `@${s.name}`
                : s.k === 'hashtag'
                  ? `#${s.tag}`
                  : '',
      )
      .join('')
      .replace(/\s+/g, ' ')
      .trim();
    if (text) return text.length > max ? `${text.slice(0, max)}…` : text;
  }
  return '';
}
