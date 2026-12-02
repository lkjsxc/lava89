// The set as others will see it, drawn while it is made: cover, title, maker, count, description and every picture.
// It shows the local file while an upload runs, so the reader sees their pictures at once.
import type { EmojiSetDraft } from '../engine/protocol.ts';
import { h, replaceChildren } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { https, type Item } from './emoji-maker-items.ts';
import { emojiPicture } from './emoji-preview.ts';
import { avatar, plainName } from './parts.ts';
import type { ViewEnv } from './registry.ts';

export function createPreview(env: ViewEnv) {
  const el = h('section', { class: 'emk-preview', 'aria-label': t('ecat.make.preview') });
  // Pictures are kept across redraws (one per address and code) so typing does not reload them; at most 401.
  let pictures = new Map<string, HTMLElement>();
  let next = new Map<string, HTMLElement>();
  const picture = (code: string, src: string, cls: string): HTMLElement => {
    const key = `${cls} ${code} ${src}`;
    const node = pictures.get(key) ?? emojiPicture(code, src, cls);
    next.set(key, node);
    return node;
  };
  return {
    el,
    draw(draft: EmojiSetDraft, items: readonly Item[], me: string): void {
      next = new Map();
      const author = env.engine.accounts.get().accounts.find((a) => a.author.pubkey === me)?.author;
      const shown = items.filter((i) => i.local || https(i.url));
      const cover = draft.image ? items.find((i) => i.url === draft.image) : undefined;
      const coverSrc = cover?.local ?? draft.image;
      replaceChildren(
        el,
        h('div', { class: 'muted emk-preview-label' }, t('ecat.make.preview')),
        h(
          'div',
          { class: 'emk-preview-card' },
          h(
            'div',
            { class: 'ecat-head' },
            coverSrc
              ? picture('', coverSrc, 'emk-cover-pic')
              : author
                ? avatar(author, 'av')
                : null,
            h(
              'div',
              { class: 'ecat-title' },
              h(
                'b',
                { class: draft.title ? 'clip' : 'clip muted' },
                draft.title || t('ecat.make.untitled'),
              ),
              h(
                'span',
                { class: 'muted ecat-by' },
                author ? `${plainName(author)} · ` : '',
                t('emoji.count', { n: draft.emojis.length }),
              ),
            ),
          ),
          draft.description ? h('p', { class: 'ecat-desc' }, draft.description) : null,
          shown.length
            ? h(
                'div',
                { class: 'ecat-grid emk-preview-grid' },
                shown.map((i) =>
                  h(
                    'div',
                    { class: 'ecat-cell' },
                    picture(`:${i.code}:`, i.local ?? i.url, 'ecat-big'),
                    h('span', { class: 'clip' }, `:${i.code}:`),
                  ),
                ),
              )
            : h('p', { class: 'muted' }, t('ecat.make.noneYet')),
        ),
      );
      pictures = next;
    },
  };
}
