// One calendar event in the Calendars list: a date leaf, then the title, when (in the reader's zone, with the
// organizer's zone when it differs), where, a short blurb and who organizes it. Pressing the row opens the event.
import type { CalendarRow } from '../engine/calendar-types.ts';
import { type Child, h } from '../shared/h.ts';
import { getLang, t } from '../shared/i18n.ts';
import {
  authorZones,
  leaf,
  length,
  type Phase,
  phase,
  wordDates,
  wordTimes,
} from './calendar-time.ts';
import { faceButton, how, nameButton } from './parts.ts';
import type { ViewEnv } from './registry.ts';

export const titleOf = (row: CalendarRow): string => row.title ?? t('cal.untitled');

/** When, as the reader's lines: the main one, then the organizer's zone when it is another one. */
export function whenLines(row: CalendarRow, now: number): { main: string; zone?: string } {
  const lang = getLang();
  const s = row.schedule;
  if (s.k === 'date') return { main: `${wordDates(s, lang, now)} · ${t('cal.allDay')}` };
  const long = length(s);
  const size = long
    ? t(long.h && long.m ? 'cal.length' : long.h ? 'cal.length.h' : 'cal.length.m', long)
    : '';
  const zones = authorZones(s);
  const end = s.end;
  const zone = !zones
    ? undefined
    : zones.end && end
      ? `${t('cal.tz', { time: wordTimes({ ...s, end: undefined }, lang, now, zones.start), zone: zones.start })} – ${t('cal.tz', { time: wordTimes({ k: 'time', start: end }, lang, now, zones.end), zone: zones.end })}`
      : t('cal.tz', { time: wordTimes(s, lang, now, zones.start), zone: zones.start });
  return {
    main: size ? `${wordTimes(s, lang, now)} · ${size}` : wordTimes(s, lang, now),
    ...(zone ? { zone } : {}),
  };
}

/** A place: its text, a link when the text is a web address (a call, a page). */
export function placeNode(place: { text: string; url?: string }): Child {
  return place.url
    ? h(
        'a',
        { href: place.url, target: '_blank', rel: 'noopener noreferrer', dir: 'auto' },
        place.text,
      )
    : h('span', { dir: 'auto' }, place.text);
}

export function openEvent(env: ViewEnv, row: CalendarRow, e: MouseEvent | KeyboardEvent): void {
  const opts = e instanceof MouseEvent ? how(e) : {};
  env.open('calendar-event', { ref: row.naddr ?? row.address, title: titleOf(row) }, opts);
}

export function renderCalendarRow(row: CalendarRow, env: ViewEnv, now: number): HTMLElement {
  const when = whenLines(row, now);
  const at: Phase = phase(row.schedule, now);
  const day = leaf(row.schedule, getLang());
  const title = h(
    'button',
    {
      class: 'cal-title',
      type: 'button',
      'data-f': 'open',
      dir: 'auto',
      title: titleOf(row),
      onclick: (e) => (e.stopPropagation(), openEvent(env, row, e as MouseEvent)),
      onauxclick: (e) =>
        void ((e as MouseEvent).button === 1 && openEvent(env, row, e as MouseEvent)),
    },
    titleOf(row),
  );
  const place = row.locations?.[0];
  const el = h(
    'article',
    { class: `cal-row${at === 'past' ? ' past' : ''}`, role: 'listitem' },
    h(
      'div',
      { class: 'cal-leaf', 'aria-hidden': 'true' },
      h('span', { class: 'cal-month' }, day.month),
      h('span', { class: 'cal-day' }, day.day),
    ),
    h(
      'div',
      { class: 'cal-body' },
      h(
        'div',
        { class: 'cal-head' },
        title,
        at === 'now' ? h('span', { class: 'cal-now' }, t('cal.now')) : null,
      ),
      h('div', { class: 'cal-when' }, when.main),
      when.zone ? h('div', { class: 'cal-tz faint', title: t('cal.tz.hint') }, when.zone) : null,
      place ? h('div', { class: 'cal-where muted' }, placeNode(place)) : null,
      row.blurb ? h('p', { class: 'cal-blurb', dir: 'auto' }, row.blurb) : null,
      h(
        'div',
        { class: 'cal-by faint' },
        faceButton(row.author, env, 'av xs'),
        nameButton(row.author, env, 'name quiet'),
        row.people ? h('span', null, `· ${t('cal.people.count', { n: row.people })}`) : null,
      ),
    ),
  );
  // The whole row opens the event; its own links and buttons keep their press.
  el.addEventListener('click', (e) => {
    if ((e.target as Element).closest('a, button')) return;
    if (window.getSelection()?.toString()) return;
    openEvent(env, row, e);
  });
  return el;
}
