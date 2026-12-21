// Who reposted (owner Post 346460: seen the way reactions are): the chip row's disclosure and the "reposted by" line,
// on the mock engine's reposter fixtures.
import { afterEach, expect, it } from 'vitest';
import type { ActivityOutput, ActivityQuery } from '../src/engine/activity-types.ts';
import { activityInput } from '../src/engine/mock/activity.ts';
import { REPOSTER_FIXTURES } from '../src/engine/mock/fixtures-reposters.ts';
import { SELF } from '../src/engine/mock/people.ts';
import { noteRow } from '../src/engine/mock/rows.ts';
import { createWorld, idOf } from '../src/engine/mock/world.ts';
import { setLang } from '../src/shared/i18n.ts';
import { createSignal } from '../src/shared/signal.ts';
import { reactionChips } from '../src/views/note-actions.ts';
import { createReactors } from '../src/views/reactors.ts';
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
  const ends = createReactors(row(fixture), env)!;
  const chips = document.body.appendChild(document.createElement('div'));
  chips.append(ends.first, ends.last);
  const toggle = ends.first as HTMLButtonElement;
  toggle.click();
  return { toggle, panel: ends.last, queries, active };
}
const names = (panel: HTMLElement) =>
  [...panel.querySelectorAll('.rgroup.reposts .ractor .name')].map((n) => n.textContent?.trim());

it('a note with reposts and no reactions still has the disclosure, and nothing to open has none', () => {
  const { env, row } = engineWith();
  const one = reactionChips(row('one'), env)!;
  expect(one.querySelector('.reactors-toggle')?.getAttribute('title')).toBe('Who reposted');
  expect(one.querySelector('.rchip')).toBeNull();
  expect(reactionChips(row('empty'), env)).toBeNull();
  setLang('ja');
  expect(
    reactionChips(row('one'), env)!.querySelector('.reactors-toggle')?.getAttribute('title'),
  ).toBe('リポストした人を表示');
});

it('one reposter is a group under the repost mark: a face, a name and a time, as a reactor', () => {
  const { toggle, panel, queries } = opened('one');
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  expect(toggle.title).toBe('Hide who reposted');
  expect(names(panel)).toEqual(['高橋 葵']);
  expect(panel.querySelector('.rgroup.reposts .rgmark .i-repost')).not.toBeNull();
  expect(panel.querySelector('.rgroup.reposts .ractor .avb')).not.toBeNull();
  expect(panel.querySelector('.ractor-at')?.textContent).not.toBe('');
  // Only what the note counts is asked for.
  expect(queries.map((q) => [q.kind, q.offset, q.fetch])).toEqual([['reposters', 0, true]]);
});

it('65 people page in order, once each, and closing releases every watch', () => {
  const { toggle, panel, queries, active } = opened('many', 20);
  expect(names(panel)).toHaveLength(20);
  for (const offset of [20, 40, 60]) {
    panel.querySelector<HTMLButtonElement>('.rmore')!.click();
    expect(queries.at(-1)).toMatchObject({ kind: 'reposters', offset, fetch: false });
  }
  const all = names(panel);
  expect(all).toHaveLength(65);
  expect(all[0]).toContain('Alexandria Rose');
  expect(all.slice(1, 4)).toEqual(['Reposter 2', 'Reposter 3', 'Reposter 4']);
  expect(new Set(all).size).toBe(65);
  expect(panel.querySelector('.rmore')).toBeNull();
  toggle.click();
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(panel.hidden).toBe(true);
  expect(active()).toBe(0);
});

it('the "reposted by" line opens the same group under itself', () => {
  const { env, row, active } = engineWith();
  const above = document.body.appendChild(document.createElement('div'));
  const line = createReposters(row('one'), env)!.line(above, 'reposted');
  line.click();
  const panel = document.getElementById(line.getAttribute('aria-controls')!)!;
  expect(panel.previousElementSibling).toBe(above);
  expect(line.getAttribute('aria-expanded')).toBe('true');
  expect(names(panel)).toEqual(['高橋 葵']);
  line.click();
  expect(panel.isConnected).toBe(false);
  expect(active()).toBe(0);
});
