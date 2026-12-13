// One chat message of a stream tab: a small face, the name, the message running on beside it, the time at the end.
// Compact on purpose: a stream tile is often parked narrow beside a timeline. The engine already left out muted
// senders and deleted messages; the text comes as the engine's segments, drawn like a note's.
import type { LiveChatRow } from '../engine/protocol.ts';
import { fullTime, noteTime } from '../shared/format.ts';
import { h } from '../shared/h.ts';
import { getLang } from '../shared/i18n.ts';
import { faceButton, nameButton, segments } from './parts.ts';
import type { ViewEnv } from './registry.ts';

export function renderLiveChat(row: LiveChatRow, env: ViewEnv): HTMLElement {
  const style = { relative: env.settings.get().relativeTime, lang: getLang() };
  return h(
    'div',
    { class: row.own ? 'lchat own' : 'lchat' },
    faceButton(row.author, env, 'av sm'),
    h(
      'div',
      { class: 'lchat-body' },
      nameButton(row.author, env, 'name lchat-name'),
      h('span', { class: 'lchat-text', dir: 'auto' }, ...segments(row.segments, env)),
    ),
    h(
      'time',
      { class: 'lchat-time faint', title: fullTime(row.at) },
      noteTime(row.at, Date.now(), style),
    ),
  );
}
