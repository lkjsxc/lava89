// The Calendars tab (Upcoming, Past) and one event's tab on the mock engine's fixture events.
import type { Page } from 'playwright-core';

type Scene = (name: string, path: string, act: (page: Page) => Promise<void>) => Promise<void>;
type Launch = (word: string, kind: string) => (page: Page) => Promise<void>;
const list = '.view[data-kind="calendar"]:visible';

export async function calendarShots(scene: Scene, launch: Launch, lang: string): Promise<void> {
  const open = launch(lang === 'ja' ? 'カレンダー' : 'Calendars', 'calendar');
  await scene('calendar', '/', async (page) => {
    await open(page);
    await page.locator(`${list} .cal-row`).first().waitFor();
  });
  await scene('calendar-past', '/', async (page) => {
    await open(page);
    await page.locator(`${list} .pkind[data-section="past"]`).click();
    await page.locator(`${list} .cal-row.past`).first().waitFor();
  });
  await scene('calendar-event', '/', async (page) => {
    await open(page);
    // The fullest fixture: a timed event with a place, a map link, tags, people and answers.
    await page.locator(`${list} .cal-row .cal-title`, { hasText: 'Nostr Tokyo meetup' }).click();
    await page.waitForSelector('.view[data-kind="calendar-event"]:visible .cal-counts');
  });
}
