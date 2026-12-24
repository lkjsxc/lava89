import type { Subscription } from '../engine/client-api.ts';
import { localActivity, watchActivity } from '../engine/my-activity-local.ts';
import { applyOps } from '../engine/ops.ts';
import type { Row } from '../engine/protocol.ts';
import { relativeTime } from '../shared/format.ts';
import { h } from '../shared/h.ts';
import { getLang, type Key, t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { knownPerson } from '../shared/people.ts';
import { loadViewState, saveViewState } from '../shared/view-state.ts';
import { avatar } from './avatars.ts';
import {
  type ActivityFilter,
  type ActivityItem,
  filters,
  matchesActivity,
  projectActivity,
} from './my-activity-model.ts';
import { plainName } from './parts.ts';
import type { ViewEnv } from './view-def.ts';

function activityIcon(item: ActivityItem): ReturnType<typeof icon> {
  switch (item.verb) {
    case 'post':
      return icon('pen');
    case 'reply':
      return icon('reply');
    case 'reaction':
      return icon('heart');
    case 'repost':
      return icon('repost');
    case 'zap':
      return icon('zap');
    case 'pin':
    case 'unpin':
      return icon('bookmark');
    case 'follow':
    case 'unfollow':
      return icon('user');
    default:
      return icon('list');
  }
}
function activityRow(item: ActivityItem, env: ViewEnv): HTMLElement {
  const person = item.author ?? (item.pubkey ? knownPerson(item.pubkey) : undefined);
  const label =
    item.snippet ||
    (person && plainName(person)) ||
    item.pubkey?.slice(0, 8) ||
    item.target?.slice(0, 8);
  const target = item.napplet
    ? () => env.open('napplet', { ref: item.napplet })
    : item.target
      ? () => env.open('thread', { id: item.target })
      : item.pubkey
        ? () => env.open('profile', { pubkey: item.pubkey })
        : undefined;
  return h(
    target ? 'button' : 'div',
    { class: 'my-activity-row', ...(target ? { onclick: target } : {}) },
    activityIcon(item),
    h('span', { class: 'my-activity-verb' }, t(`myActivity.${item.verb}` as Key)),
    person && person.pubkey !== env.engine.me() ? avatar(person, 'av my-activity-avatar') : null,
    h('span', { class: 'my-activity-target' }, label ?? ''),
    h(
      'time',
      { class: 'muted', 'data-relative-at': item.at, title: new Date(item.at).toLocaleString() },
      relativeTime(item.at, Date.now(), getLang()),
    ),
  );
}
export function mountMyActivity(el: HTMLElement, env: ViewEnv): () => void {
  el.classList.add('my-activity');
  const state = loadViewState<{ filter?: ActivityFilter }>(env.instance);
  let filter = filters.includes(state.filter!) ? state.filter! : 'all';
  let sub: Subscription | undefined;
  let account = '';
  let generation = 0;
  let rows: readonly Row[] = [];
  let loading = false;
  const body = h('div');
  const chips = h('div', { class: 'my-activity-filters' });
  const draw = (): void => {
    const items = account
      ? projectActivity(rows, account, localActivity(account)).filter((r) =>
          matchesActivity(r, filter),
        )
      : [];
    chips.replaceChildren(
      ...filters.map((f) =>
        h(
          'button',
          {
            class: 'my-activity-chip',
            'aria-pressed': f === filter ? 'true' : 'false',
            onclick: () => {
              filter = f;
              saveViewState(env.instance, { filter });
              draw();
            },
          },
          t(`myActivity.filter.${f}` as Key),
        ),
      ),
    );
    body.replaceChildren(
      ...(items.length
        ? items.map((r) => activityRow(r, env))
        : [
            h(
              'p',
              { class: 'muted', role: 'status' },
              t(loading ? 'feed.loading' : 'myActivity.empty'),
            ),
          ]),
    );
  };
  el.replaceChildren(
    h(
      'div',
      { class: 'my-activity-inner' },
      h('h2', null, t('view.my-activity')),
      chips,
      body,
      h('p', { class: 'muted my-activity-footer' }, t('myActivity.footer')),
    ),
  );
  const stop = (): void => {
    generation++;
    sub?.close();
    sub = undefined;
    rows = [];
    account = '';
    loading = false;
  };
  const start = (): void => {
    const next = env.engine.me();
    if (sub && next === account && env.visible.get()) return;
    stop();
    if (!next || !env.visible.get()) return draw();
    account = next;
    loading = true;
    draw();
    const own = generation;
    sub = env.engine.open(
      { source: 'profile', account, pubkey: account, show: 'all' },
      {
        rows(next) {
          if (generation === own) {
            rows = next;
            draw();
          }
        },
        patch(ops) {
          if (generation === own) {
            rows = applyOps(rows, ops);
            draw();
          }
        },
        state(s) {
          if (generation === own) {
            loading = s.phase !== 'done' && s.phase !== 'failed';
            draw();
          }
        },
      },
      el,
      { visible: true },
    );
    sub.window('top', 0, 200, true);
  };
  const offAccount = env.engine.accounts.subscribe(start);
  const offVisible = env.visible.subscribe(start);
  const offLocal = watchActivity(draw);
  start();
  return () => {
    offAccount();
    offVisible();
    offLocal();
    stop();
  };
}
