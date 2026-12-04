import { recordActivity } from '../engine/my-activity-local.ts';
// The signed manifest is projected by the engine, never parsed from note text.
import type { NappletManifest, NoteRow } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { toast } from '../views/parts.ts';
import type { ViewEnv } from '../views/registry.ts';
import type { MenuItem } from '../wm/menus.ts';
import { nappletName, nappletSaved, saveNapplet } from './napplet-catalog.ts';
import { nappletAddress } from './napplet-tab-target.ts';

export function nappletSaveItem(manifest: NappletManifest, env: ViewEnv): MenuItem {
  const keep = !nappletSaved(manifest);
  return {
    label: t(keep ? 'napplet.save' : 'napplet.remove'),
    run: () => {
      if (!saveNapplet(manifest, keep)) toast(env.layer, t('napplet.saveFailed'));
      else if (keep)
        recordActivity(env.engine.me(), {
          verb: 'napplet',
          at: Date.now(),
          napplet: manifest.shareReference ?? manifest.reference,
        });
    },
  };
}

export function nappletPostBody(row: NoteRow, env: ViewEnv): HTMLElement {
  const manifest = row.napplet;
  if (!manifest) return h('div', { class: 'content' });
  const title = nappletName(manifest);
  return h(
    'div',
    { class: 'content' },
    h(
      'div',
      { class: 'napplet-post' },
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
            { class: 'muted clip napplet-version', title: manifest.hash },
            t('napplet.version', { version: manifest.version ?? manifest.hash.slice(0, 7) }),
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
              address: nappletAddress(manifest),
            });
          },
        },
        t('napplet.open'),
      ),
    ),
  );
}
