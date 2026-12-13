// The `calendar` source (NIP-52): finished rows of calendar events and the reader's RSVP. The engine parses, checks
// and bounds every field (docs/calendar-events.md); the interface formats the schedule in the reader's zone.
import type { Author, Millis } from './protocol.ts';

/** A day-long or multi-day event: `start` and the exclusive `end` are `YYYY-MM-DD` in no zone. Without `end` it
 * is the one day `start`. */
export type CalendarDates = { readonly k: 'date'; readonly start: string; readonly end?: string };
/** A timed event. Without `end` it is an instant. `startTz`/`endTz` are the zone names the author gave (unchecked
 * by the engine beyond their shape); `endTz` is only set when it differs from `startTz`. */
export type CalendarTimes = {
  readonly k: 'time';
  readonly start: Millis;
  readonly end?: Millis;
  readonly startTz?: string;
  readonly endTz?: string;
};
export type RsvpStatus = 'accepted' | 'tentative' | 'declined';
export type CalendarRow = {
  readonly kind: 'calendarEvent';
  /** The id of the retained revision. */
  readonly key: string;
  /** `kind:pubkey:d`. */
  readonly address: string;
  readonly naddr?: string | null;
  readonly author: Author;
  /** When this revision was signed. */
  readonly at: Millis;
  readonly title?: string;
  readonly schedule: CalendarDates | CalendarTimes;
  /** Distinct valid participant keys. */
  readonly people: number;
  /** Each location's text; `url` when the text is itself a web link (a call, a page). */
  readonly locations?: readonly { readonly text: string; readonly url?: string }[];
  /** The centre of the event's geohash, rounded to its precision. */
  readonly geo?: { readonly lat: number; readonly lon: number };
  readonly image?: string;
  readonly hashtags?: readonly string[];
  /** The account's own event. */
  readonly mine?: boolean;
  /** List rows: the summary, or the description's first line. */
  readonly blurb?: string;
  // A selected event (`ref`) only.
  readonly summary?: string;
  readonly description?: string;
  readonly links?: readonly string[];
  readonly participants?: readonly { readonly author: Author; readonly role?: string }[];
  /** Each person's latest answer counts once; muted people are left out. `answers` is newest first, bounded. */
  readonly rsvp?: {
    readonly accepted: number;
    readonly tentative: number;
    readonly declined: number;
    readonly answers: readonly {
      readonly author: Author;
      readonly status: RsvpStatus;
      readonly at: Millis;
    }[];
  };
  readonly myRsvp?: RsvpStatus;
};
/** The account's NIP-52 answer (kind 31925) to the retained event at `address`. */
export type CalendarRsvpPublish = {
  readonly k: 'rsvp';
  readonly address: string;
  readonly status: RsvpStatus;
};
