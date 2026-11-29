// The Write tab's preview (docs/articles.md): the draft as readers will see it, parsed by the engine
// (`article.preview`) and drawn by the article page's own parts. Refreshed 300ms after typing stops.
import type { Article } from '../engine/protocol.ts';
import { h, replaceChildren } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { blocks } from './article-blocks.ts';
import { articleTop } from './article-face.ts';
import { disposeNoteImages } from './note-media.ts';
import type { ViewEnv } from './registry.ts';
import { type ArticleDraft, topicsOf } from './write-store.ts';

export function createPreview(env: ViewEnv, get: () => ArticleDraft) {
  const el = h('div', { class: 'wpreview', 'aria-live': 'off' });
  let timer: ReturnType<typeof setTimeout> | undefined;
  let asked = 0;
  let drawn = '';
  let minutes = 0;
  const quiet = (key: 'write.previewEmpty' | 'write.previewFailed'): void => {
    disposeNoteImages(el);
    replaceChildren(el, h('div', { class: 'wquiet' }, t(key)));
  };
  const draw = async (): Promise<void> => {
    const d = get();
    const sig = JSON.stringify([d.title, d.summary, d.image, d.topics, d.body]);
    if (sig === drawn) return;
    if (!d.title.trim() && !d.body.trim()) {
      drawn = sig;
      return quiet('write.previewEmpty');
    }
    const mine = ++asked;
    const parsed = await env.engine.articles?.preview(d.body);
    if (mine !== asked) return;
    if (!parsed) return quiet('write.previewFailed');
    drawn = sig;
    minutes = parsed.minutes;
    const a: Article = {
      identifier: d.identifier,
      address: '',
      title: d.title,
      summary: d.summary || undefined,
      image: d.image || undefined,
      topics: topicsOf(d.topics),
      minutes: parsed.minutes,
      blocks: parsed.blocks,
    };
    // What scrolls stays where it was: the preview is redrawn in place.
    disposeNoteImages(el);
    replaceChildren(
      el,
      h(
        'div',
        { class: 'wpage' },
        articleTop(a, env),
        h('div', { class: 'ameta' }, h('span', {}, t('article.minutes', { n: a.minutes }))),
        a.topics.length
          ? h(
              'div',
              { class: 'atags' },
              a.topics.map((tag) => h('span', { class: 'chip' }, `#${tag}`)),
            )
          : null,
        h('div', { class: 'aprose' }, blocks(a.blocks, { env, title: a.title })),
      ),
    );
  };
  return {
    el,
    /** The engine's reading time of the last drawn preview (0 before the first). */
    minutes: () => minutes,
    refresh(now = false): void {
      clearTimeout(timer);
      if (now) void draw();
      else timer = setTimeout(() => void draw(), 300);
    },
    dispose(): void {
      clearTimeout(timer);
      asked++;
      disposeNoteImages(el);
    },
  };
}
