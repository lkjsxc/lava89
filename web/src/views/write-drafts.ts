// Drafts kept on this device, listed on the Articles home (docs/articles.md): a press continues one in Write; removing
// one offers Undo. Published drafts with no later change are not listed.
import { clockOf, dayOf } from '../shared/format.ts';
import { h, replaceChildren } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { toast } from './parts.ts';
import type { ViewEnv } from './registry.ts';
import { changed as differs } from './write-publish.ts';
import { type ArticleDraft, isEmpty, listDrafts, putDraft, removeDraft } from './write-store.ts';

export function createDraftList(
  env: ViewEnv,
  choose: (d: ArticleDraft) => void,
  matches: (d: ArticleDraft) => boolean = () => true,
) {
  const drafts = h('div', { class: 'wdrafts' });
  const drawDrafts = (): void => {
    const kept = listDrafts().filter((d) => !isEmpty(d) && differs(d) && matches(d));
    if (!kept.length) return drafts.replaceChildren();
    replaceChildren(
      drafts,
      h('div', { class: 'wdrafts-head' }, t('write.drafts')),
      kept.map((d) =>
        h(
          'div',
          { class: 'wdraft' },
          h(
            'button',
            { class: 'wdraft-open', type: 'button', onclick: () => choose(d) },
            h(
              'span',
              { class: 'clip' },
              d.title.trim() || d.body.trim().slice(0, 80) || t('write.draft.untitled'),
            ),
            h('span', { class: 'muted' }, t('articles.draft')),
            h('time', {}, `${dayOf(d.updatedAt)} ${clockOf(d.updatedAt)}`),
          ),
          h(
            'button',
            {
              class: 'wdraft-x',
              type: 'button',
              title: t('write.draft.remove'),
              'aria-label': t('write.draft.remove'),
              onclick: () => {
                const gone = removeDraft(d.id);
                drawDrafts();
                if (gone)
                  toast(env.layer, t('write.draft.removed'), () => (putDraft(gone), drawDrafts()));
              },
            },
            '×',
          ),
        ),
      ),
    );
  };
  return { el: drafts, draw: drawDrafts };
}
