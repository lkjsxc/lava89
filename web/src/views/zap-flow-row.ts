// One zap in the Zaps tab and in a profile's Zaps: amount, who zapped whom, the comment, and what was zapped.
// A finished row from the engine; nothing here parses a receipt. Every row is provider-authorized, so none is marked.
import type { Author, ZapFlowRow } from '../engine/protocol.ts';
import { fullTime, relativeTime } from '../shared/format.ts';
import { h } from '../shared/h.ts';
import { getLang, t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { faceButton, how, nameButton } from './parts.ts';
import type { ViewEnv } from './registry.ts';
import { zapFoot } from './zap-acts.ts';
import { zapSats } from './zap-receipts.ts';

/** From 10,000 sats an amount takes the accent, so large zaps stand out in a fast flow. */
const LARGE_MSAT = 10_000_000n;

const person = (a: Author, env: ViewEnv): HTMLElement =>
  h('span', { class: 'zflow-person' }, faceButton(a, env, 'av sm'), nameButton(a, env));

/** `recipient` is left out where the page is already about them (a profile's received zaps). */
export type ZapLine = Omit<ZapFlowRow, 'kind' | 'key' | 'recipient'> &
  Partial<Pick<ZapFlowRow, 'recipient'>>;

export function renderZapFlow(row: ZapLine, env: ViewEnv): HTMLElement {
  const large = BigInt(row.amountMsat) >= LARGE_MSAT;
  const amount = h(
    'div',
    {
      class: large ? 'zflow-amount large' : 'zflow-amount',
      title: t('zap.sats', { amount: zapSats(row.amountMsat) }),
    },
    h('b', null, zapSats(row.amountMsat)),
    h('span', { class: 'zflow-unit' }, 'sats'),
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
  const target = row.noteId;
  const open = (event: MouseEvent): void => env.open('thread', { id: target }, how(event));
  const what = target
    ? h(
        'button',
        {
          class: row.snippet ? 'zflow-target' : 'zflow-target muted',
          title: row.snippet ?? t('zaps.note'),
          onclick: (event) => open(event as MouseEvent),
          onauxclick: (event) =>
            void ((event as MouseEvent).button === 1 && open(event as MouseEvent)),
        },
        row.snippet || t('zaps.note'),
      )
    : null;
  return h(
    'div',
    { class: 'zflow' },
    amount,
    h(
      'div',
      { class: 'zflow-body' },
      who,
      row.comment ? h('div', { class: 'zflow-comment', dir: 'auto' }, row.comment) : null,
      zapFoot(what, row.act, env),
    ),
  );
}
