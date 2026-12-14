// A calendar event's answers: the reader's own (Going, Maybe, Can't go, published as a NIP-52 RSVP through the
// usual signed path) and everyone else's that the relays hold, each person once by their latest answer.
import type { CalendarRow, RsvpStatus } from '../engine/calendar-types.ts';
import { h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import { ability, denied, drawOff, failureText } from './can.ts';
import { faceButton, nameButton, toast } from './parts.ts';
import type { ViewEnv } from './registry.ts';

export const STATUS: readonly (readonly [RsvpStatus, Key])[] = [
  ['accepted', 'cal.going'],
  ['tentative', 'cal.maybe'],
  ['declined', 'cal.cantGo'],
];
export const statusWord = (s: RsvpStatus): string => t(STATUS.find(([k]) => k === s)![1]);

/** Answers being sent, by account and event address, each with the generation of the send that made it. A redraw
 *  while one signs keeps its choice, another account sees only its own, and a send that settles late clears only
 *  its own entry. Bound: one entry per account and address, removed when its send settles. */
export type RsvpPending = Map<string, { readonly status: RsvpStatus; readonly gen: number }>;
let generation = 0;
const slot = (as: string, address: string): string => `${as}\n${address}`;

/** The choice the active account is sending for `row`, if any. */
export const pendingFor = (
  pending: RsvpPending,
  env: ViewEnv,
  row: CalendarRow,
): RsvpStatus | undefined => pending.get(slot(env.engine.me(), row.address))?.status;

/** The reader's answer. Shown as sent only once a relay accepts it: until then the row keeps the old answer. */
export function rsvpControls(
  row: CalendarRow,
  env: ViewEnv,
  pending: RsvpPending,
  redraw: () => void,
): HTMLElement {
  const can = ability(env.engine);
  const sending = pendingFor(pending, env, row);
  const shown = sending ?? row.myRsvp;
  const send = async (status: RsvpStatus): Promise<void> => {
    if (can !== 'ok') return denied(env, can);
    const as = env.engine.me();
    const key = slot(as, row.address);
    if (pending.has(key) || status === row.myRsvp) return;
    const gen = ++generation;
    pending.set(key, { status, gen });
    redraw();
    let said: string;
    try {
      const result = await env.engine.act({
        a: 'publish',
        as,
        what: { k: 'rsvp', address: row.address, status },
      });
      said = result.ok
        ? t('cal.answer.saved', { status: statusWord(status) })
        : result.error
          ? failureText(result.error)
          : t('cal.answer.unconfirmed');
    } catch {
      said = failureText(undefined);
    }
    if (pending.get(key)?.gen === gen) pending.delete(key);
    redraw();
    toast(env.layer, said);
  };
  const buttons = STATUS.map(([status, label]) => {
    const on = shown === status;
    const b = h(
      'button',
      {
        class: `chip${on ? ' on' : ''}`,
        type: 'button',
        'aria-pressed': on,
        'data-f': `rsvp-${status}`,
        disabled: Boolean(sending) && !on,
        onclick: () => void send(status),
      },
      t(label),
    );
    drawOff(b, can);
    return b;
  });
  return h(
    'div',
    { class: 'cal-answer' },
    h('span', { class: 'cal-answer-label muted' }, t('cal.answer')),
    h('div', { class: 'seg-ctl', role: 'group', 'aria-label': t('cal.answer') }, buttons),
  );
}

/** Everyone's answers, grouped as Going, Maybe, Can't go. */
export function rsvpList(row: CalendarRow, env: ViewEnv): HTMLElement {
  const r = row.rsvp;
  const total = r ? r.accepted + r.tentative + r.declined : 0;
  return h(
    'section',
    { class: 'cal-section' },
    h('h3', null, t('cal.answers')),
    r && total
      ? [
          h(
            'p',
            { class: 'cal-counts' },
            t('cal.counts', { accepted: r.accepted, tentative: r.tentative, declined: r.declined }),
          ),
          ...STATUS.map(([status, label]) => {
            const who = r.answers.filter((a) => a.status === status);
            return who.length
              ? h(
                  'div',
                  { class: 'cal-group' },
                  h('span', { class: 'cal-group-label faint' }, t(label)),
                  h(
                    'div',
                    { class: 'cal-people' },
                    who.map((a) =>
                      h(
                        'span',
                        { class: 'cal-person' },
                        faceButton(a.author, env, 'av xs'),
                        nameButton(a.author, env, 'name quiet'),
                      ),
                    ),
                  ),
                )
              : null;
          }),
        ]
      : h('p', { class: 'muted' }, t('cal.answers.none')),
    h('p', { class: 'cal-basis faint' }, t('cal.answers.basis')),
  );
}
