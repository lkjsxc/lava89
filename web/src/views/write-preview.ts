// The Write tab's preview (docs/articles.md): the draft as readers will see it, parsed by the engine
// (`article.preview`) and drawn by the article page's own parts. Refreshed 300ms after typing stops.
import type { Article } from '../engine/protocol.ts';
import { h, replaceChildren } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { blocks } from './article-blocks.ts';
import { articleCount, articleTop } from './article-face.ts';
import { disposeNoteImages } from './note-media.ts';
import type { ViewEnv } from './registry.ts';
import { type ArticleDraft, topicsOf } from './write-store.ts';

export function createPreview(env: ViewEnv, get: () => ArticleDraft) {
  const el = h('div', { class: 'wpreview', 'aria-live': 'off' });
  let timer: ReturnType<typeof setTimeout> | undefined;
  let asked = 0;
  let drawn = '';
  let chars = 0;
  let onDraw = (): void => {};
  const quiet = (key: 'write.previewEmpty' | 'write.previewFailed'): void => {
    disposeNoteImages(el);
    replaceChildren(el, h('div', { class: 'wquiet' }, t(key)));
  };
  const draw = async (): Promise<void> => {
    const d = get();
    const sig = JSON.stringify([d.title, d.summary, d.image, d.topics, d.body]);
    if (sig === drawn) return;
    const mine = asked;
    if (!d.title.trim() && !d.body.trim()) {
      drawn = sig;
      chars = 0;
      quiet('write.previewEmpty');
      onDraw();
      return;
    }
    const parsed = await env.engine.articles?.preview(d.body);
    if (mine !== asked) return;
    if (!parsed) return quiet('write.previewFailed');
    drawn = sig;
    chars = parsed.chars;
    const a: Article = {
      identifier: d.identifier,
      address: '',
      title: d.title,
      summary: d.summary || undefined,
      image: d.image || undefined,
      topics: topicsOf(d.topics),
      chars: parsed.chars,
      blocks: parsed.blocks,
    };
    // What scrolls stays where it was: the preview is redrawn in place.
    const keep = el.scrollTop;
    disposeNoteImages(el);
    replaceChildren(
      el,
      h(
        'div',
        { class: 'wpage' },
        articleTop(a, env),
        h('div', { class: 'ameta' }, h('span', {}, articleCount(a.chars))),
        a.topics.length
          ? h(
              'div',
              { class: 'atags' },
              a.topics.map((tag) => h('span', { class: 'chip' }, `#${tag}`)),
            )
          : null,
        h(
          'div',
          { class: 'aprose' },
          blocks(a.blocks, { env, title: a.title }).map((node, i) => {
            const source = a.blocks[i]?.line;
            if (node instanceof HTMLElement && source !== undefined)
              node.dataset.line = String(source);
            return node;
          }),
        ),
      ),
    );
    el.scrollTop = keep;
    onDraw();
  };
  return {
    onDraw(fn: () => void): void {
      onDraw = fn;
    },
    el,
    /** The engine's visible character count of the last drawn preview (0 before the first). */
    chars: () => chars,
    refresh(now = false): void {
      clearTimeout(timer);
      asked++;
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
