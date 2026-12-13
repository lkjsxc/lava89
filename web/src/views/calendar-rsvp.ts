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

/** The reader's answer. `pending` holds the choice being sent, so a redraw while it signs keeps it. */
export function rsvpControls(
  row: CalendarRow,
  env: ViewEnv,
  pending: { status?: RsvpStatus },
  redraw: () => void,
): HTMLElement {
  const can = ability(env.engine);
  const shown = pending.status ?? row.myRsvp;
  const send = async (status: RsvpStatus): Promise<void> => {
    if (can !== 'ok') return denied(env, can);
    if (pending.status || status === row.myRsvp) return;
    const as = env.engine.me();
    pending.status = status;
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
        : failureText(result.error);
    } catch {
      said = failureText(undefined);
    }
    pending.status = undefined;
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
        disabled: Boolean(pending.status) && !on,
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
