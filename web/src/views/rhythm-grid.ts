// The posting rhythm map: weekday rows by 24 hour columns, a faint total at each row's end and one bar per hour
// under them. Built once; a draw only changes shades, numbers and tooltips, so nothing moves while rows arrive.
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { hourText, level, type Rhythm } from './rhythm-model.ts';

const words = (key: 'rhythm.days' | 'rhythm.daysLong'): string[] => t(key).split(' ');

export function createRhythmGrid(): { el: HTMLElement; draw(r: Rhythm, label: string): void } {
  const short = words('rhythm.days');
  const long = words('rhythm.daysLong');
  const map = h('div', { class: 'rhythm-map', role: 'img' });
  map.append(h('span', { 'aria-hidden': 'true' }));
  for (let hour = 0; hour < 24; hour++)
    map.append(
      h('span', { class: 'rhythm-hour', 'aria-hidden': 'true' }, hour % 3 ? '' : String(hour)),
    );
  map.append(h('span', { 'aria-hidden': 'true' }));
  const cells: HTMLElement[] = [];
  const sums: HTMLElement[] = [];
  for (let day = 0; day < 7; day++) {
    map.append(h('span', { class: 'rhythm-day', 'aria-hidden': 'true' }, short[day] ?? ''));
    for (let hour = 0; hour < 24; hour++) {
      const cell = h('i', { class: 'rhythm-cell', 'data-l': '0' });
      cells.push(cell);
      map.append(cell);
    }
    const sum = h('span', { class: 'rhythm-sum', 'aria-hidden': 'true' });
    sums.push(sum);
    map.append(sum);
  }
  map.append(h('span', { 'aria-hidden': 'true' }));
  const bars: HTMLElement[] = [];
  for (let hour = 0; hour < 24; hour++) {
    const bar = h('i');
    bars.push(bar);
    map.append(h('span', { class: 'rhythm-bar', 'aria-hidden': 'true' }, bar));
  }
  map.append(h('span', { 'aria-hidden': 'true' }));
  const legend = h(
    'div',
    { class: 'rhythm-legend', 'aria-hidden': 'true' },
    h('span', null, t('rhythm.fewer')),
    ...[0, 1, 2, 3, 4].map((l) => h('i', { class: 'rhythm-cell', 'data-l': String(l) })),
    h('span', null, t('rhythm.more')),
  );
  const el = h('div', { class: 'rhythm-figure' }, map, legend);
  return {
    el,
    draw(r, label) {
      map.setAttribute('aria-label', label);
      const busiestHour = Math.max(0, ...r.hours);
      for (let day = 0; day < 7; day++) {
        for (let hour = 0; hour < 24; hour++) {
          const count = r.cells[day * 24 + hour] ?? 0;
          const cell = cells[day * 24 + hour]!;
          const shade = String(level(count, r.max));
          if (cell.dataset.l !== shade) cell.dataset.l = shade;
          cell.title = t('rhythm.cell', {
            day: long[day] ?? '',
            from: hourText(hour),
            to: hourText(hour + 1),
            count,
          });
        }
        const total = r.days[day] ?? 0;
        sums[day]!.textContent = r.total ? String(total) : '';
        sums[day]!.title = t('rhythm.day', { day: long[day] ?? '', count: total });
      }
      for (let hour = 0; hour < 24; hour++) {
        const count = r.hours[hour] ?? 0;
        const bar = bars[hour]!;
        bar.style.height = busiestHour ? `${Math.round((100 * count) / busiestHour)}%` : '0';
        bar.parentElement!.title = t('rhythm.hour', {
          from: hourText(hour),
          to: hourText(hour + 1),
          count,
        });
      }
    },
  };
}
