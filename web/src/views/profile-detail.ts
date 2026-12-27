// Finished public detail rows; no event parsing or network work in the view.
import type { ProfileDetailRow } from '../engine/protocol.ts';
import { nappletName } from '../napplets/napplet-catalog.ts';
import { hostOf } from '../shared/address.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import type { NoteImageQueue } from './note-image-queue.ts';
import { how } from './parts.ts';
import type { ViewEnv } from './registry.ts';
import { renderZapFlow } from './zap-flow-row.ts';

export function renderProfileDetail(
  row: ProfileDetailRow,
  env: ViewEnv,
  queueImage?: NoteImageQueue,
): HTMLElement {
  if (row.type === 'relay') {
    const host = hostOf(row.url);
    const open = (event: MouseEvent) =>
      env.open('relay', { relay: row.url, title: host }, how(event));
    return h(
      'button',
      {
        class: 'profile-detail profile-relay',
        onclick: (event) => open(event as MouseEvent),
        onauxclick: (event) => {
          if ((event as MouseEvent).button === 1) open(event as MouseEvent);
        },
        title: row.url,
      },
      h(
        'div',
        { class: 'profile-detail-copy' },
        h('div', { class: 'profile-detail-line' }, host),
        h('div', { class: 'profile-detail-line muted' }, row.url),
      ),
      row.read ? h('span', { class: 'badge' }, t('profile.relay.read')) : null,
      row.write ? h('span', { class: 'badge' }, t('profile.relay.write')) : null,
    );
  }
  if (row.type === 'napplet') {
    const title = nappletName(row.manifest);
    const open = (event: MouseEvent) =>
      env.open(
        'napplet',
        { ref: row.manifest.shareReference ?? row.manifest.reference, title },
        how(event),
      );
    return h(
      'div',
      { class: 'profile-detail profile-napplet' },
      h('span', { class: 'profile-detail-icon' }, icon('sparkle')),
      h(
        'div',
        { class: 'profile-detail-copy' },
        h('div', { class: 'profile-detail-line', title }, title),
        h(
          'div',
          { class: 'profile-detail-line muted', title: row.manifest.description },
          row.manifest.description,
        ),
      ),
      h(
        'button',
        {
          class: 'lnk',
          onclick: (event) => open(event as MouseEvent),
          onauxclick: (event) => {
            if ((event as MouseEvent).button === 1) open(event as MouseEvent);
          },
        },
        t('profile.napplets.open'),
      ),
    );
  }
  // The Zaps tab's row. A zap this person sent names both, since the row's person is who received it while its controls
  // answer who sent it.
  const { act, actor, anonymous, amountMsat, at, eventContext, unverified } = row;
  const sent = act !== undefined && actor !== undefined && act.actor.pubkey !== actor.pubkey;
  return renderZapFlow(
    {
      amountMsat,
      at,
      ...(sent ? { sender: act.actor, recipient: actor } : actor ? { sender: actor } : {}),
      ...(anonymous ? { anonymous } : {}),
      ...(act ? { act } : {}),
      ...(act?.comment ? { comment: act.comment } : {}),
      ...(eventContext ? { eventContext } : {}),
      ...(unverified ? { unverified } : {}),
    },
    env,
    queueImage,
  );
}
