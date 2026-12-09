// Settings, Notes: Reaction button. What the heart button of notes and acts sends, per account (quick-reaction.ts).
import { h } from '../shared/h.ts';
import { both, t } from '../shared/i18n.ts';
import { chooseQuick, HEART, isHeart, quickFace, quickOf, quickText } from './quick-reaction.ts';
import { drawQuickReaction } from './quick-reaction-owner.ts';
import type { ViewEnv } from './registry.ts';
import { type Entry, frame, searchText } from './settings-entry.ts';

export function quickEntry(env: ViewEnv): Entry {
  const name = 'set.quickReaction';
  const [group = '', title = ''] = t(name).split(': ');
  const face = h('span', { class: 'squick-face' });
  const choose: HTMLButtonElement = h(
    'button',
    { class: 'btn squick', onclick: () => chooseQuick(env, choose) },
    face,
    h('span', null, t('set.quickReaction.choose')),
  );
  const reset = h(
    'button',
    {
      class: 'sreset',
      title: t('settings.resetHint'),
      onclick: () => env.settings.patch({ quickReaction: null }),
    },
    t('settings.reset'),
  );
  const node = frame(
    group,
    title,
    reset,
    h('div', { class: 'muted' }, t('set.quickReaction.d')),
    h('div', null, choose),
  );
  node.dataset.entry = 'quickReaction';
  drawQuickReaction(choose, env.settings, (chosen) => {
    const quick = chosen ?? HEART;
    face.replaceChildren(quickFace(quick));
    choose.setAttribute('aria-label', `${title}: ${quickText(quick)}`);
  });
  return {
    group,
    text: searchText(both(name), both('set.quickReaction.d'), 'quick reaction like heart'),
    node,
    sync() {
      const changed = !isHeart(quickOf(env));
      node.classList.toggle('changed', changed);
      reset.hidden = !changed;
      return changed;
    },
  };
}
