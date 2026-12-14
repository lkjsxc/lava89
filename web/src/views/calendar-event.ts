// One calendar event in its own tab: what and when (in the reader's zone, with the organizer's zone when it
// differs), where, who organizes it, the reader's answer, the description, the people named and everyone's answers.
// Its blocks are keyed, so a new answer arriving redraws the answers and leaves the rest, and the keyboard, alone.
import type { CalendarRow } from '../engine/calendar-types.ts';
import { type Child, h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import type { Disposer } from '../shared/signal.ts';
import { loadViewState } from '../shared/view-state.ts';
import { placeNode, titleOf, whenLines } from './calendar-row.ts';
import { pendingFor, type RsvpPending, rsvpControls, rsvpList } from './calendar-rsvp.ts';
import { phase } from './calendar-time.ts';
import { ability } from './can.ts';
import { type Keyed, reconcile, watchList } from './lists.ts';
import { copy, faceButton, how, nameButton, showBanner } from './parts.ts';
import type { ViewEnv } from './registry.ts';

/** A block's own fields: its node is drawn again only when these change. */
type Block = { readonly key: string; readonly data: unknown };

const line = (name: 'clock' | 'globe' | 'link', ...body: Child[]): HTMLElement =>
  h(
    'div',
    { class: 'cal-line' },
    h('span', { class: 'cal-icon faint' }, icon(name)),
    h('div', null, body),
  );
const mapLink = (geo: { lat: number; lon: number }): HTMLElement =>
  h(
    'a',
    {
      class: 'cal-map',
      href: `https://www.openstreetmap.org/?mlat=${geo.lat}&mlon=${geo.lon}#map=16/${geo.lat}/${geo.lon}`,
      target: '_blank',
      rel: 'noopener noreferrer',
      title: t('cal.map.hint'),
    },
    t('cal.map'),
  );

function head(row: CalendarRow, env: ViewEnv, now: number): HTMLElement {
  const when = whenLines(row, now);
  const at = phase(row.schedule, now);
  const banner = row.image ? h('div', { class: 'cal-banner' }) : null;
  if (banner && row.image) showBanner(banner, row.image);
  return h(
    'header',
    { class: 'cal-detail-head' },
    banner,
    h(
      'h2',
      { class: 'cal-name', dir: 'auto' },
      titleOf(row),
      at === 'now' ? h('span', { class: 'cal-now' }, t('cal.now')) : null,
    ),
    line(
      'clock',
      h('div', null, when.main),
      when.zone ? h('div', { class: 'faint', title: t('cal.tz.hint') }, when.zone) : null,
    ),
    row.locations?.length || row.geo
      ? line(
          'globe',
          ...(row.locations ?? []).map((p) => h('div', null, placeNode(p))),
          row.geo ? mapLink(row.geo) : null,
        )
      : null,
    h(
      'div',
      { class: 'cal-organizer' },
      faceButton(row.author, env, 'av sm'),
      h(
        'div',
        null,
        nameButton(row.author, env),
        h('div', { class: 'faint' }, t(row.mine ? 'cal.yours' : 'cal.organizer')),
      ),
    ),
  );
}

function actions(
  row: CalendarRow,
  env: ViewEnv,
  pending: RsvpPending,
  redraw: () => void,
  now: number,
): HTMLElement {
  return h(
    'div',
    { class: 'cal-actions' },
    phase(row.schedule, now) === 'past'
      ? h('p', { class: 'muted' }, t('cal.answer.ended'))
      : rsvpControls(row, env, pending, redraw),
    h(
      'div',
      { class: 'cal-tools' },
      h(
        'button',
        {
          class: 'btn',
          type: 'button',
          'data-f': 'copy',
          onclick: () => void copy(env, row.naddr ?? row.address),
        },
        t('cal.copy'),
      ),
      h(
        'button',
        {
          class: 'btn',
          type: 'button',
          'data-f': 'json',
          onclick: (e) => env.open('event-json', { id: row.key }, how(e as MouseEvent)),
        },
        t('cal.json'),
      ),
    ),
  );
}

function about(row: CalendarRow, env: ViewEnv): HTMLElement {
  return h(
    'section',
    { class: 'cal-section' },
    row.summary && row.summary !== row.description
      ? h('p', { class: 'cal-summary', dir: 'auto' }, row.summary)
      : null,
    row.description ? h('p', { class: 'cal-desc', dir: 'auto' }, row.description) : null,
    row.hashtags?.length
      ? h(
          'div',
          { class: 'cal-tags' },
          row.hashtags.map((tag) =>
            h(
              'button',
              {
                class: 'chip',
                type: 'button',
                onclick: (e) => env.open('hashtag', { tag }, how(e as MouseEvent)),
              },
              `#${tag}`,
            ),
          ),
        )
      : null,
    row.links?.length
      ? line(
          'link',
          ...row.links.map((url) =>
            h(
              'div',
              null,
              h(
                'a',
                { href: url, target: '_blank', rel: 'noopener noreferrer', class: 'cal-url' },
                url,
              ),
            ),
          ),
        )
      : null,
  );
}

function people(row: CalendarRow, env: ViewEnv): HTMLElement {
  return h(
    'section',
    { class: 'cal-section' },
    h(
      'h3',
      null,
      t('cal.people'),
      row.people > (row.participants?.length ?? 0)
        ? h('span', { class: 'faint' }, ` ${t('cal.people.count', { n: row.people })}`)
        : null,
    ),
    h(
      'div',
      { class: 'cal-people' },
      (row.participants ?? []).map((p) =>
        h(
          'span',
          { class: 'cal-person' },
          faceButton(p.author, env, 'av xs'),
          nameButton(p.author, env, 'name quiet'),
          p.role ? h('span', { class: 'faint' }, p.role) : null,
        ),
      ),
    ),
  );
}

export function mountCalendarEvent(el: HTMLElement, env: ViewEnv): Disposer {
  const { ref } = loadViewState<{ ref: string }>(env.instance);
  const body = h('div', { class: 'cal-detail' });
  const status = h('div', { class: 'fstate muted' });
  el.replaceChildren(h('div', { class: 'cal cal-event' }, body, status));
  if (!ref) {
    status.textContent = t('cal.missing');
    return () => {};
  }
  const cache: Keyed = new Map(); // bound: the five blocks of one event
  const pending: RsvpPending = new Map(); // bound: one entry per account and this event, while it sends
  let row: CalendarRow | undefined;
  let loaded = false;
  let failed = false;
  const draw = (): void => {
    const now = Date.now();
    status.textContent = row
      ? ''
      : failed
        ? t('cal.failed')
        : loaded
          ? t('cal.missing')
          : t('cal.loading');
    const r = row;
    if (!r) return void reconcile(body, cache, [], () => h('div'));
    env.setTitle(titleOf(r));
    const at = phase(r.schedule, now);
    const { summary, description, hashtags, links, participants, people: count, rsvp } = r;
    const blocks: Block[] = [
      {
        key: 'head',
        data: [r.title, r.schedule, r.locations, r.geo, r.image, r.author, r.mine, at],
      },
      {
        key: 'actions',
        data: [
          r.key,
          r.naddr,
          r.myRsvp,
          at,
          env.engine.me(),
          pendingFor(pending, env, r),
          ability(env.engine),
        ],
      },
      ...(summary || description || hashtags?.length || links?.length
        ? [{ key: 'about', data: [summary, description, hashtags, links] }]
        : []),
      ...(participants?.length ? [{ key: 'people', data: [participants, count] }] : []),
      { key: 'answers', data: rsvp ?? null },
    ];
    reconcile(body, cache, blocks, (b) =>
      b.key === 'head'
        ? head(r, env, now)
        : b.key === 'actions'
          ? actions(r, env, pending, draw, now)
          : b.key === 'about'
            ? about(r, env)
            : b.key === 'people'
              ? people(r, env)
              : rsvpList(r, env),
    );
  };
  const stop = watchList(
    env,
    'calendar',
    (rows, done, s) => {
      row = rows.find((r): r is CalendarRow => r.kind === 'calendarEvent');
      loaded = done || loaded;
      failed = s?.phase === 'failed';
      draw();
    },
    () => ({ ref }),
  );
  const offs = [
    env.engine.accounts.subscribe(() => draw()),
    env.visible.subscribe((on) => void (on && draw())),
  ];
  return () => {
    for (const off of offs) off();
    stop();
  };
}
