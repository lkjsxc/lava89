// Two pages of the Docs tab that draw themselves. Shortcuts: the key table itself (`shared/keys.ts`), so it lists
// exactly the keys that work. About: what this is, which engine answers, and where its source and licence are.
import { h } from '../shared/h.ts';
import { getLang, type Key, t } from '../shared/i18n.ts';
import { groupText, KEY_GROUPS, KEYS, type KeyId, keyCaps, keyText } from '../shared/keys.ts';
import { buildFacts } from './about-facts.ts';
import type { ViewEnv } from './registry.ts';

export const SOURCE_URL = 'https://github.com/lkjsxc/lava89';

export function mountShortcuts(el: HTMLElement): () => void {
  const ids = Object.keys(KEYS) as KeyId[];
  el.replaceChildren(
    ...KEY_GROUPS.flatMap((group) => [
      h('h3', { class: 'sgroup' }, t(groupText(group))),
      h(
        'dl',
        { class: 'keys' },
        ids
          .filter((id) => KEYS[id].group === group)
          .map((id) => [
            h(
              'dt',
              null,
              keyCaps(id).map((cap) => h('kbd', null, cap)),
            ),
            h('dd', null, t(keyText(id))),
          ]),
      ),
    ]),
    h('h3', { class: 'sgroup' }, t('docs.hints')),
    h('p', null, t('docs.hints.b')),
  );
  return () => undefined;
}

export function mountAbout(el: HTMLElement, env: ViewEnv): () => void {
  const link = (href: string, text: string): HTMLElement =>
    h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text);
  const facts = buildFacts(env.engine);
  el.replaceChildren(
    h('p', { class: 'aname' }, h('b', null, 'lava89'), ` ${__VERSION__}`),
    h('p', { class: 'muted' }, t('about.what')),
    h(
      'dl',
      { class: 'facts' },
      facts.rows,
      h('dt', null, t('about.source')),
      h('dd', null, link(SOURCE_URL, SOURCE_URL.replace('https://', ''))),
      h('dt', null, t('about.previous')),
      h('dd', null, link('https://lkjstr.lkjsxc.com/?lava89-backup=1', t('about.previous.link'))),
      h('dt', null, t('docs.privacy')),
      h('dd', null, link('/docs/privacy/', t('docs.privacy'))),
      h('dt', null, t('view.docs')),
      h(
        'dd',
        null,
        ['about', 'features', 'guide', 'nostr', 'shortcuts', 'faq', 'nips', 'changelog'].map((id) =>
          h('span', null, link(`/${getLang()}/${id}.html`, t(`site.${id}` as Key)), ' '),
        ),
      ),
      h('dt', null, t('about.licence')),
      h('dd', null, link('/LICENSE.txt', 'Apache License 2.0')),
    ),
  );
  return facts.dispose;
}
