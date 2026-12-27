// One zap in the Zaps tab and in a profile's Zaps: amount, who zapped whom, the comment, and what was zapped.
// A finished row from the engine; nothing here parses a receipt. A row nobody vouches for says so.
import type { Author, ZapFlowRow } from '../engine/protocol.ts';
import { fullTime, relativeTime } from '../shared/format.ts';
import { h } from '../shared/h.ts';
import { getLang, t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import type { NoteImageQueue } from './note-image-queue.ts';
import { faceButton, nameButton } from './parts.ts';
import type { ViewEnv } from './registry.ts';
import { zapFoot } from './zap-acts.ts';
import { zapSats } from './zap-receipts.ts';
import { unverified } from './zap-subject.ts';

/** From 10,000 sats an amount takes the accent, so large zaps stand out in a fast flow. */
const LARGE_MSAT = 10_000_000n;

const person = (a: Author, env: ViewEnv): HTMLElement =>
  h('span', { class: 'zflow-person' }, faceButton(a, env, 'av sm'), nameButton(a, env));

/** `recipient` is left out where the page is already about them (a profile's received zaps). */
export type ZapLine = Omit<ZapFlowRow, 'kind' | 'key' | 'recipient'> &
  Partial<Pick<ZapFlowRow, 'recipient'>>;

export function renderZapFlow(
  row: ZapLine,
  env: ViewEnv,
  queueImage?: NoteImageQueue,
): HTMLElement {
  const large = !row.unverified && BigInt(row.amountMsat) >= LARGE_MSAT;
  const amount = h(
    'div',
    {
      class: `zflow-amount${large ? ' large' : ''}${row.unverified ? ' muted' : ''}`,
      title: t('zap.sats', { amount: zapSats(row.amountMsat) }),
    },
    h('b', null, zapSats(row.amountMsat)),
    h('span', { class: 'zflow-unit' }, 'sats'),
    row.unverified ? unverified('zflow-unit') : null,
  );
  const from = row.sender
    ? person(row.sender, env)
    : h(
        'span',
        { class: 'zflow-person zflow-anon muted' },
        t(row.anonymous === 'private' ? 'profile.zaps.private' : 'profile.zaps.anonymous'),
      );
  const who = h(
    'div',
    { class: 'zflow-who' },
    from,
    ...(row.recipient
      ? [
          h('span', { class: 'zflow-to', role: 'img', 'aria-label': t('zaps.to') }, icon('right')),
          person(row.recipient, env),
        ]
      : []),
    h(
      'time',
      { class: 'zflow-time muted', title: fullTime(row.at) },
      relativeTime(row.at, Date.now(), getLang()),
    ),
  );
  return h(
    'div',
    { class: 'zflow' },
    amount,
    h(
      'div',
      { class: 'zflow-body' },
      who,
      row.comment ? h('div', { class: 'zflow-comment', dir: 'auto' }, row.comment) : null,
    ),
    ...zapFoot(row.eventContext?.[0], row.act, env, queueImage),
  );
}
