// Finished public detail rows; no event parsing or network work in the view.
import type { ProfileDetailRow } from '../engine/protocol.ts';
import { nappletName } from '../napplets/napplet-catalog.ts';
import { hostOf } from '../shared/address.ts';
import { fullTime, relativeTime } from '../shared/format.ts';
import { h } from '../shared/h.ts';
import { getLang, t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { faceButton, how, nameButton } from './parts.ts';
import type { ViewEnv } from './registry.ts';
import { zapSats } from './zap-receipts.ts';

export function renderProfileDetail(row: ProfileDetailRow, env: ViewEnv): HTMLElement {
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
  const time = h(
    'time',
    { class: 'muted profile-detail-time', title: fullTime(row.at) },
    relativeTime(row.at, Date.now(), getLang()),
  );
  return h(
    'div',
    { class: 'profile-detail profile-zap-row' },
    h(
      'b',
      { class: 'profile-zap-amount' },
      icon('zap'),
      t('zap.sats', { amount: zapSats(row.amountMsat) }),
    ),
    row.actor ? faceButton(row.actor, env, 'av sm') : null,
    h(
      'div',
      { class: 'profile-detail-copy' },
      row.actor
        ? nameButton(row.actor, env)
        : h(
            'div',
            { class: 'muted' },
            t(row.anonymous === 'private' ? 'profile.zaps.private' : 'profile.zaps.anonymous'),
          ),
      row.snippet && row.noteId
        ? h(
            'button',
            {
              class: 'profile-detail-line profile-zap-snippet muted',
              title: row.snippet,
              onclick: (event) => env.open('thread', { id: row.noteId }, how(event as MouseEvent)),
            },
            row.snippet,
          )
        : null,
    ),
    time,
  );
}
