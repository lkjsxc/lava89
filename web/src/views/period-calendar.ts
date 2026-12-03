import { padDatePart } from '../shared/date-input.ts';
import { h } from '../shared/h.ts';
import { getLang, t } from '../shared/i18n.ts';

const civil = (date: Date): string => date.toISOString().slice(0, 10);
const daysIn = (year: number, month: number): number =>
  new Date(Date.UTC(year, month + 1, 0)).getUTCDate();

export function createPeriodCalendar(initial: string, today: string) {
  // UTC here represents calendar coordinates. No time zone arithmetic is needed to move a day.
  let selected = initial;
  let cursor = new Date(`${initial}T00:00:00Z`);
  let active: HTMLButtonElement;
  const monthLabel = h('span', { 'aria-live': 'polite' });
  const grid = h('div', { class: 'period-grid', role: 'grid', 'aria-label': t('filter.pickDate') });
  const dateLabel = new Intl.DateTimeFormat(getLang(), { dateStyle: 'full', timeZone: 'UTC' });
  const headings = h(
    'div',
    { class: 'period-week', role: 'row' },
    t('filter.weekdays')
      .split(' ')
      .map((day) => h('span', { role: 'columnheader' }, day)),
  );
  const draw = (focus = false): void => {
    const year = cursor.getUTCFullYear();
    const month = cursor.getUTCMonth();
    monthLabel.textContent = `${String(year).padStart(4, '0')}/${padDatePart(month + 1)}`;
    const offset = new Date(Date.UTC(year, month, 1)).getUTCDay();
    const last = daysIn(year, month);
    const weeks = Array.from({ length: Math.ceil((offset + last) / 7) }, (_, week) =>
      h(
        'div',
        { class: 'period-week', role: 'row' },
        Array.from({ length: 7 }, (_, index) => {
          const day = week * 7 + index - offset + 1;
          if (day < 1 || day > last) return h('span', { role: 'gridcell' });
          const date = new Date(Date.UTC(year, month, day));
          const key = civil(date);
          const button = h(
            'button',
            {
              type: 'button',
              tabindex: day === cursor.getUTCDate() ? 0 : -1,
              'aria-label': dateLabel.format(date),
              'aria-current': key === today ? 'date' : undefined,
              onclick: () => {
                selected = key;
                cursor = date;
                draw(true);
              },
            },
            day,
          );
          if (day === cursor.getUTCDate()) active = button;
          return h('div', { role: 'gridcell', 'aria-selected': key === selected }, button);
        }),
      ),
    );
    grid.replaceChildren(headings, ...weeks);
    if (focus) active.focus({ preventScroll: true });
  };
  const moveDay = (date: Date, focus: boolean): void => {
    if (date.getUTCFullYear() < 100 || date.getUTCFullYear() > 9999) return;
    cursor = date;
    draw(focus);
  };
  const moveMonth = (by: number, focus = false): void => {
    const first = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + by, 1));
    first.setUTCDate(
      Math.min(cursor.getUTCDate(), daysIn(first.getUTCFullYear(), first.getUTCMonth())),
    );
    moveDay(first, focus);
  };
  grid.addEventListener('keydown', (e) => {
    switch (e.key) {
      case 'PageUp':
      case 'PageDown':
        e.preventDefault();
        moveMonth(e.key === 'PageUp' ? -1 : 1, true);
        return;
      case 'ArrowLeft':
      case 'ArrowRight':
      case 'ArrowUp':
      case 'ArrowDown': {
        e.preventDefault();
        const shift = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
        const date = new Date(cursor);
        date.setUTCDate(date.getUTCDate() + shift);
        moveDay(date, true);
      }
    }
  });
  const nav = (step: number, sign: string, key: 'filter.prevMonth' | 'filter.nextMonth') =>
    h('button', { type: 'button', 'aria-label': t(key), onclick: () => moveMonth(step) }, sign);
  const head = h(
    'div',
    { class: 'period-month' },
    nav(-1, '‹', 'filter.prevMonth'),
    monthLabel,
    nav(1, '›', 'filter.nextMonth'),
  );
  draw();
  return {
    head,
    grid,
    focus: () => active.focus({ preventScroll: true }),
    selected: () => selected,
    select: (date: string) => {
      selected = date;
      moveDay(new Date(`${date}T00:00:00Z`), false);
    },
  };
}
