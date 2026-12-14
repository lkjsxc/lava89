// The Calendars tab and a calendar event's tab in the view registry (docs/design.md#calendars).
import { mountCalendarEvent } from './calendar-event.ts';
import { mountCalendars } from './calendar-list.ts';
import { gated } from './gated.ts';
import type { ViewDef } from './view-def.ts';

/** The `calendar` source and the `rsvp` publication arrived with protocol 35 (protocol.ts); an older Worker gets
 *  neither tab. */
export const CALENDAR_SINCE = 35;

export const calendarViews: readonly ViewDef[] = [
  {
    id: 'calendar',
    share: 'own',
    title: 'view.calendar',
    hint: 'view.calendar.hint',
    launch: true,
    aliases: 'calendar events meetup schedule rsvp nip52 カレンダー 予定 イベント オフ会',
    since: CALENDAR_SINCE,
    mount: gated(CALENDAR_SINCE, 'cal.unsupported', mountCalendars),
  },
  {
    id: 'calendar-event',
    share: 'unsupported',
    title: 'view.calendar-event',
    hint: 'view.calendar-event.hint',
    launch: false,
    since: CALENDAR_SINCE,
    mount: gated(CALENDAR_SINCE, 'cal.unsupported', mountCalendarEvent),
  },
];
