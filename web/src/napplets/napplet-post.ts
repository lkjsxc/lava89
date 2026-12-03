// The signed manifest is projected by the engine, never parsed from note text.
import type { NoteRow } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import type { ViewEnv } from '../views/registry.ts';
import { nappletName } from './napplet-catalog.ts';

export function nappletPostBody(row: NoteRow, env: ViewEnv): HTMLElement {
  const manifest = row.napplet;
  if (!manifest) return h('div', { class: 'content' });
  const title = nappletName(manifest);
  return h(
    'div',
    { class: 'content' },
    h(
      'div',
      { class: 'ncard napplet-card napplet-post' },
      h(
        'div',
        { class: 'napplet-post-head' },
        icon('sparkle'),
        h(
          'div',
          { class: 'napplet-pick' },
          h('b', null, title),
          h(
            'span',
            { class: 'faint napplet-desc', title: manifest.description },
            manifest.description,
          ),
          h(
            'span',
            { class: 'muted clip', title: manifest.hash },
            t('napplet.version', { version: manifest.version ?? manifest.hash.slice(0, 12) }),
          ),
        ),
      ),
      h(
        'button',
        {
          type: 'button',
          class: 'btn primary',
          onclick: (event) => {
            event.stopPropagation();
            env.open('napplet', {
              ref: row.shareEvent ?? manifest.reference,
              title,
              eventId: row.id,
            });
          },
        },
        t('napplet.open'),
      ),
    ),
  );
}
