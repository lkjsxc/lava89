import {
  localDate,
  type PeriodEdge,
  type PeriodInput,
  padDatePart,
  periodAt,
  periodBound,
} from '../shared/date-input.ts';
import { h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import { createPeriodCalendar } from './period-calendar.ts';

export const periodError = (error: 'gap' | 'unreadable'): string =>
  t(error === 'gap' ? 'filter.dateGap' : 'filter.dateUnreadable');

const clock = (date: Date): [number, number, number] => [
  date.getHours(),
  date.getMinutes(),
  date.getSeconds(),
];

function createClockPart(label: Key, max: number, initial: number) {
  const input = h('input', {
    type: 'number',
    'aria-label': t(label),
    inputmode: 'numeric',
    min: 0,
    max,
    step: 1,
    value: padDatePart(initial),
  });
  const set = (value: number): void => {
    input.value = padDatePart(value);
  };
  const step = (delta: number): void => {
    const number = input.valueAsNumber;
    const next = Number.isInteger(number) && number >= 0 && number <= max ? number + delta : 0;
    set((next + max + 1) % (max + 1));
  };
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    step(e.key === 'ArrowUp' ? 1 : -1);
  });
  input.addEventListener('blur', () => {
    const value = input.valueAsNumber;
    if (Number.isInteger(value) && value >= 0 && value <= max) set(value);
  });
  const button = (delta: number, sign: string, key: 'filter.clockUp' | 'filter.clockDown') =>
    h(
      'button',
      { type: 'button', 'aria-label': t(key, { part: t(label) }), onclick: () => step(delta) },
      sign,
    );
  return {
    el: h(
      'div',
      { class: 'period-clock-part' },
      button(1, '▲', 'filter.clockUp'),
      input,
      button(-1, '▼', 'filter.clockDown'),
    ),
    get: () => input.valueAsNumber,
    set,
  };
}

export function createPeriodPicker(
  edge: 'start' | 'end',
  initial: PeriodEdge | undefined,
  anchor: HTMLElement,
  commit: (next: PeriodEdge | undefined) => void,
): HTMLDialogElement {
  const now = new Date();
  const instant = typeof initial === 'number' ? new Date(initial * 1000) : undefined;
  const today = localDate(now);
  const initialDay = instant ? localDate(instant) : initial;
  const date =
    typeof initialDay === 'string' && periodBound(initialDay, 'start') !== undefined
      ? initialDay
      : today;
  const calendar = createPeriodCalendar(date, today);
  const time: readonly [number, number, number] = instant
    ? clock(instant)
    : edge === 'start'
      ? [0, 0, 0]
      : [23, 59, 59];
  const [hour, minute, second] = [
    createClockPart('filter.hours', 23, time[0]),
    createClockPart('filter.minutes', 59, time[1]),
    createClockPart('filter.seconds', 59, time[2]),
  ];
  const caption = h(
    'div',
    { class: 'period-edge muted', id: crypto.randomUUID() },
    t(edge === 'start' ? 'filter.dateFrom' : 'filter.dateTo'),
  );
  const dialog = h('dialog', {
    class: 'period-picker',
    'aria-label': t('filter.pickDate'),
    'aria-describedby': caption.id,
  });
  const toggle = h('input', { type: 'checkbox', role: 'switch', checked: !!instant });
  const error = h('div', { class: 'error date-hint', role: 'status', hidden: true });
  const showError = (message?: string): void => {
    error.textContent = message ?? '';
    error.hidden = !message;
    place();
  };
  const nowButton = h(
    'button',
    {
      class: 'lnk',
      type: 'button',
      onclick: () => {
        const date = new Date();
        calendar.select(localDate(date));
        hour.set(date.getHours());
        minute.set(date.getMinutes());
        second.set(date.getSeconds());
      },
    },
    t('filter.dateNow'),
  );
  const colon = () => h('span', { 'aria-hidden': 'true' }, ':');
  const controls = h(
    'div',
    { class: 'period-clock', hidden: !toggle.checked },
    hour.el,
    colon(),
    minute.el,
    colon(),
    second.el,
    nowButton,
  );
  toggle.addEventListener('change', () => {
    controls.hidden = !toggle.checked;
    showError();
  });
  dialog.addEventListener('input', () => showError());
  calendar.grid.addEventListener('click', () => showError());
  nowButton.addEventListener('click', () => showError());
  const apply = (next: PeriodEdge | undefined): void => {
    dialog.close();
    commit(next);
  };
  const done = (): void => {
    const day = calendar.selected();
    const parts = [hour.get(), minute.get(), second.get()] as const;
    let result: PeriodInput;
    if (!toggle.checked)
      result = periodBound(day, edge) === undefined ? { error: 'gap' } : { value: day };
    else if (instant && day === initialDay && parts.every((part, i) => part === time[i]))
      result = { value: Math.floor(instant.getTime() / 1000) };
    else result = periodAt(day, parts);
    if ('error' in result) showError(periodError(result.error));
    else apply(result.value);
  };
  dialog.append(
    caption,
    calendar.head,
    calendar.grid,
    h('label', { class: 'period-switch' }, toggle, t('filter.setTime')),
    controls,
    error,
    h(
      'div',
      { class: 'period-actions' },
      h(
        'button',
        { class: 'lnk', type: 'button', onclick: () => apply(undefined) },
        t('filter.dateClear'),
      ),
      h('button', { class: 'btn primary', type: 'button', onclick: done }, t('filter.dateDone')),
    ),
  );
  const place = (): void => {
    const { left, top, bottom } = anchor.getBoundingClientRect();
    const { offsetWidth: width, offsetHeight: height } = dialog;
    const x = Math.max(8, Math.min(left, window.innerWidth - width - 8));
    const y =
      bottom + height + 12 <= window.innerHeight ? bottom + 4 : Math.max(8, top - height - 4);
    dialog.style.setProperty('--period-left', `${x}px`);
    dialog.style.setProperty('--period-top', `${y}px`);
  };
  dialog.addEventListener('click', (e) => {
    if (e.target !== dialog) return;
    const { left, right, top, bottom } = dialog.getBoundingClientRect();
    if (e.clientX < left || e.clientX > right || e.clientY < top || e.clientY > bottom)
      dialog.close();
  });
  // The modal's controls and native Escape handling take precedence over feed shortcuts.
  dialog.addEventListener('keydown', (e) => e.stopPropagation());
  anchor.after(dialog);
  dialog.showModal();
  place();
  calendar.focus();
  const resize = new ResizeObserver(place);
  resize.observe(dialog);
  const lifetime = new AbortController();
  window.addEventListener('resize', place, { signal: lifetime.signal });
  dialog.addEventListener(
    'close',
    () => {
      lifetime.abort();
      resize.disconnect();
    },
    { once: true },
  );
  return dialog;
}
