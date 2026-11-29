// Drafts kept on this device, listed under a fresh Write tab's bar (docs/articles.md): a press continues one; removing
// one offers Undo. Published drafts with no later change are not listed.
import { clockOf } from '../shared/format.ts';
import { h, replaceChildren } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { toast } from './parts.ts';
import type { ViewEnv } from './registry.ts';
import { changed as differs } from './write-publish.ts';
import { type ArticleDraft, isEmpty, listDrafts, putDraft, removeDraft } from './write-store.ts';

export function createDraftList(
  env: ViewEnv,
  current: () => ArticleDraft,
  choose: (d: ArticleDraft) => void,
) {
  const drafts = h('div', { class: 'wdrafts' });
  const drawDrafts = (): void => {
    const draft = current();
    const others = listDrafts().filter((d) => d.id !== draft.id && differs(d));
    if (!isEmpty(draft) || !others.length) return drafts.replaceChildren();
    replaceChildren(
      drafts,
      h('div', { class: 'wdrafts-head' }, t('write.drafts')),
      others.map((d) =>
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
            h('time', {}, `${new Date(d.updatedAt).toLocaleDateString()} ${clockOf(d.updatedAt)}`),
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
