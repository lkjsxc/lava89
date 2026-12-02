// Who reposted: the list under the repost count and the "reposted by" line, on the mock engine's reposter fixtures.
import { afterEach, expect, it } from 'vitest';
import type { ActivityOutput, ActivityQuery } from '../src/engine/activity-types.ts';
import { activityInput } from '../src/engine/mock/activity.ts';
import { REPOSTER_FIXTURES } from '../src/engine/mock/fixtures-reposters.ts';
import { SELF } from '../src/engine/mock/people.ts';
import { noteRow } from '../src/engine/mock/rows.ts';
import { createWorld, idOf } from '../src/engine/mock/world.ts';
import { setLang } from '../src/shared/i18n.ts';
import { createSignal } from '../src/shared/signal.ts';
import type { ViewEnv } from '../src/views/registry.ts';
import { createReposters } from '../src/views/reposters.ts';
import { setup } from './acts-fixture.ts';

const NOW = 1794000000000;
const me = SELF.author.pubkey;
afterEach(() => {
  document.body.replaceChildren();
  setLang('en');
});

function engineWith(page = 40) {
  const world = createWorld(NOW);
  const queries: ActivityQuery[] = [];
  let active = 0;
  const core = { world, now: () => NOW, post: (_m: unknown) => {} };
  const watch = (query: ActivityQuery, listen: (o: ActivityOutput) => void) => {
    queries.push(query);
    active++;
    let released = false;
    const release = (): void => {
      if (!released) active--;
      released = true;
    };
    // As the client does: a settled answer closes its own request.
    core.post = (m) => {
      const out = m as ActivityOutput;
      listen(out);
      if (!out.pending) release();
    };
    activityInput(core as never, {
      t: 'activity',
      req: `r-${queries.length}`,
      query: { ...query, limit: page },
    });
    return release;
  };
  const { env } = setup();
  const full = {
    ...env,
    visible: createSignal(true),
    engine: {
      ...env.engine,
      me: () => me,
      accounts: createSignal({ accounts: [] }),
      activity: { watch },
    },
  } as unknown as ViewEnv;
  const row = (fixture: keyof typeof REPOSTER_FIXTURES) =>
    noteRow(world, world.byId.get(idOf(REPOSTER_FIXTURES[fixture]))!, { me });
  return { env: full, row, queries, active: () => active };
}

function opened(fixture: keyof typeof REPOSTER_FIXTURES, page?: number) {
  const { env, row, queries, active } = engineWith(page);
  const host = document.body.appendChild(document.createElement('div'));
  const door = createReposters(row(fixture), env)!;
  const count = door.count(host, '1')!;
  count.click();
  const panel = document.getElementById(count.getAttribute('aria-controls')!)!;
  return { count, panel, queries, active, host };
}
const names = (panel: HTMLElement) =>
  [...panel.querySelectorAll('.repost-person .name')].map((n) => n.textContent?.trim());

it('an empty answer says so, and the panel opens under the control that was pressed', () => {
  const { count, panel, queries, host } = opened('empty');
  expect(count.getAttribute('aria-expanded')).toBe('true');
  expect(panel.previousElementSibling).toBe(host);
  expect(panel.dataset.state).toBe('empty');
  expect(panel.textContent).toContain('No reposts found yet.');
  expect(queries[0]).toMatchObject({ kind: 'reposters', offset: 0, fetch: true });
});

it('one reposter has a face, a name and a time', () => {
  const { panel } = opened('one');
  expect(names(panel)).toEqual(['高橋 葵']);
  expect(panel.querySelector('.repost-person .avb')).not.toBeNull();
  expect(panel.querySelector('.repost-at')?.textContent).not.toBe('');
});

it('65 people page in order, once each, and closing releases every watch', () => {
  const { count, panel, queries, active } = opened('many', 20);
  expect(names(panel)).toHaveLength(20);
  for (const offset of [20, 40, 60]) {
    panel.querySelector<HTMLButtonElement>('.repost-more')!.click();
    expect(queries.at(-1)).toMatchObject({ offset, fetch: false });
  }
  const all = names(panel);
  expect(all).toHaveLength(65);
  expect(all[0]).toContain('Alexandria Rose');
  expect(all.slice(1, 4)).toEqual(['Reposter 2', 'Reposter 3', 'Reposter 4']);
  expect(new Set(all).size).toBe(65);
  expect(panel.querySelector('.repost-more')).toBeNull();
  count.click();
  expect(count.getAttribute('aria-expanded')).toBe('false');
  expect(panel.isConnected).toBe(false);
  expect(active()).toBe(0);
});

it('the "reposted by" line opens the same list and moves it under itself', () => {
  const { env, row } = engineWith();
  const above = document.body.appendChild(document.createElement('div'));
  const below = document.body.appendChild(document.createElement('div'));
  const door = createReposters(row('one'), env)!;
  const count = door.count(below, '1')!;
  const line = door.line(above, 'reposted');
  count.click();
  line.click();
  const panel = document.getElementById(line.getAttribute('aria-controls')!)!;
  expect(panel.previousElementSibling).toBe(above);
  expect(line.getAttribute('aria-expanded')).toBe('true');
  expect(count.getAttribute('aria-expanded')).toBe('true');
  line.click();
  expect(panel.isConnected).toBe(false);
  expect(count.getAttribute('aria-expanded')).toBe('false');
});
