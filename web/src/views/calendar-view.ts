// The Calendars tab and a calendar event's tab in the view registry (docs/design.md#calendars).
import { mountCalendarEvent } from './calendar-event.ts';
import { mountCalendars } from './calendar-list.ts';
import { gated } from './gated.ts';
import type { ViewDef } from './view-def.ts';

/** The `calendar` source shipped with protocol 32's Worker without a version step of its own (protocol.ts). */
export const CALENDAR_SINCE = 32;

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
