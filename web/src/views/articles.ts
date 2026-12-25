// The Articles tab (docs/articles.md): a home for long-form reading and writing with Write as a place inside it. The
// home lists the reader's drafts and published articles; Write opens in the same tab and its first button returns.
// The saved `place` of a tab says where it was; the old `write` tab kind opens at Write.

import { t } from '../shared/i18n.ts';
import { loadViewState, saveViewState } from '../shared/view-state.ts';
import { mountArticlesHome } from './articles-home.ts';
import type { ViewEnv } from './registry.ts';
import { mountWrite, type WriteState } from './write.ts';
import { watchSending } from './write-sending.ts';
import type { ArticleDraft } from './write-store.ts';

export const mountArticles =
  (first: 'home' | 'write') =>
  (el: HTMLElement, env: ViewEnv): (() => void) => {
    const state = loadViewState<WriteState>(env.instance);
    state.place ??= first;
    let stop = (): void => {};
    const show = (): void => {
      stop();
      el.replaceChildren();
      el.scrollTop = 0;
      el.classList.toggle('feed', state.place === 'home');
      if (state.place === 'write') {
        stop = mountWrite(el, env, state, () => place('home'));
      } else {
        env.setTitle(t('view.articles'));
        stop = mountArticlesHome(el, env, {
          section: state.section,
          search: state.search ?? '',
          find: (text) => ((state.search = text), saveViewState(env.instance, state)),
          chose: (section) => ((state.section = section), saveViewState(env.instance, state)),
          write: (draft?: ArticleDraft) => {
            state.draft = draft?.id;
            state.edit = undefined;
            place('write');
          },
        });
      }
    };
    const place = (next: 'home' | 'write'): void => {
      state.place = next;
      show();
      saveViewState(env.instance, state);
    };
    show();
    const settled = watchSending(env, el);
    return () => {
      settled();
      stop();
    };
  };
