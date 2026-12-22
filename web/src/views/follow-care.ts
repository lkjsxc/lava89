// Follow care tab (docs/design.md#follow-care): this device's signed follow list, and on request each relay's copy,
// with the people only those copies still name. Reads are finite and owned by this tab: a cache read on open, a
// relay probe only when asked. Evidence lives in memory until close, replacement or scope loss; nothing is saved.
import { FOLLOW_AGAIN_SINCE, FOLLOW_CARE_SINCE } from '../engine/client-follow-care.ts';
import type { FollowCareOutcome } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import { drawDevice, drawLost, drawRelays } from './follow-care-draw.ts';
import { applyCare, type CareRead, createRead, finished } from './follow-care-model.ts';
import { createCarePeople } from './follow-care-people.ts';
import { gated } from './gated.ts';
import { act } from './note-actions.ts';
import type { ViewDef, ViewEnv } from './view-def.ts';

export const followCareView: ViewDef = {
  id: 'follow-care',
  share: 'own',
  title: 'view.follow-care',
  hint: 'view.follow-care.hint',
  launch: true,
  aliases:
    'follow list recovery restore lost follows contacts kind3 nostrflu フォロー 復元 消えた 整理',
  since: FOLLOW_CARE_SINCE,
  mount: gated(FOLLOW_CARE_SINCE, 'fc.unsupported', (el, env) => mountFollowCare(el, env)),
};

/** The Worker refuses a second start on a port within one second (follow-care.md, Limits). */
const SPACING_MS = 1100;
const FAILED: Partial<Record<string, Key>> = {
  busy: 'fc.busy',
  restricted: 'fc.restricted',
  tooLarge: 'fc.tooLarge',
};

export function mountFollowCare(el: HTMLElement, env: ViewEnv): () => void {
  el.classList.add('fcv');
  const device = h('section', { class: 'fc-device' });
  const relays = h('section', { class: 'fc-relays' });
  const lost = h('section', { class: 'fc-lost' });
  el.append(h('div', { class: 'fc', 'data-f': 'follow-care' }, device, relays, lost));
  const people = createCarePeople(env, el);

  let read: CareRead | undefined;
  let close: (() => void) | undefined;
  let notice: string | undefined;
  /** Follow all again is on its way to the relays. */
  let following = false;
  let unavailable = false;
  /** Another Follow care tab on this page took the read: this one waits for a press. */
  let elsewhere = false;
  let lastStart = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let account = env.engine.me();
  const ac = new AbortController();

  const end = (): void => {
    clearTimeout(timer);
    close?.();
    close = undefined;
  };
  const whenShown = (fn: () => void): void => {
    if (document.visibilityState !== 'hidden') return fn();
    document.addEventListener('visibilitychange', () => fn(), { once: true, signal: ac.signal });
  };
  const start = (probe: boolean): void => {
    end();
    unavailable = false;
    elsewhere = false;
    read = env.engine.me() ? createRead(probe) : undefined;
    const pending = read;
    draw();
    if (!pending) return;
    timer = setTimeout(() => begin(pending), Math.max(0, lastStart + SPACING_MS - Date.now()));
  };
  const begin = (mine: CareRead): void => {
    const care = env.engine.followCare;
    if (read !== mine) return;
    if (!care) return void ((unavailable = true), draw());
    lastStart = Date.now();
    const query = { kind: 'recovery', mode: mine.probe ? 'probe' : 'cacheOnly' } as const;
    const stop = care.start(
      query,
      (state) => {
        if (read !== mine) return;
        applyCare(mine, state);
        if (mine.outcome) settle(mine, mine.outcome);
        draw();
      },
      (reason) => {
        if (read !== mine) return;
        close = undefined;
        read = undefined;
        if (reason === 'replaced') return void ((elsewhere = true), draw());
        if (reason === 'revoked') notice = mine.probe ? t('fc.cleared') : notice;
        // A hidden page cannot read; it reads this device again once shown. Anything else waits for the engine.
        if (document.visibilityState === 'hidden' || reason === 'revoked')
          whenShown(() => start(false));
        else unavailable = true;
        draw();
      },
    );
    if (read === mine) close = stop;
  };
  // A failed or cancelled read keeps nothing it assembled: say why, then after a probe read this device again.
  const settle = (mine: CareRead, outcome: FollowCareOutcome): void => {
    if (outcome.kind !== 'failed' && outcome.kind !== 'cancelled') return;
    close = undefined;
    read = undefined;
    notice = t(outcome.kind === 'failed' ? (FAILED[outcome.error] ?? 'fc.failed') : 'fc.stopped');
    // The Worker has no committed account (still loading, or signed out there): the account change reads again.
    if (outcome.kind === 'failed' && outcome.error === 'accountUnavailable') return;
    if (mine.probe) start(false);
  };
  const take = (): void => {
    notice = undefined;
    start(false);
  };
  const ask = (): void => {
    notice = undefined;
    start(true);
  };
  const stop = (): void => {
    notice = t('fc.stopped');
    start(false);
  };
  /** One signed edit for everyone only the copies name, built on the newest list the relays answer with. */
  const followAll = (pubkeys: readonly string[]): void => {
    const mine = account;
    if (following || !pubkeys.length || env.engine.me() !== mine) return;
    following = true;
    draw();
    void act(env, (as) => ({ a: 'follow.many', as, pubkeys })).then((ok) => {
      following = false;
      if (ac.signal.aborted || env.engine.me() !== mine) return;
      if (!ok) return draw();
      const count = pubkeys.length;
      notice =
        count === 1 ? t('fc.followed.one') : t('fc.followed', { count: count.toLocaleString() });
      start(false);
    });
  };

  function draw(): void {
    const asking = !!read?.probe && !finished(read);
    el.dataset.state = !env.engine.me()
      ? 'signed-out'
      : unavailable
        ? 'unavailable'
        : elsewhere
          ? 'elsewhere'
          : !read
            ? 'idle'
            : asking
              ? 'asking'
              : finished(read)
                ? 'done'
                : 'reading';
    drawDevice(device, env, { read, notice, unavailable, elsewhere, asking, ask, stop, take });
    drawRelays(relays, read);
    const can = (env.engine.info.get()?.version ?? 0) >= FOLLOW_AGAIN_SINCE;
    drawLost(lost, read, people, can ? { following, followAll } : undefined);
  }

  const offAccounts = env.engine.accounts.subscribe(() => {
    if (env.engine.me() === account) return;
    account = env.engine.me();
    notice = undefined;
    start(false);
  });
  // A reconnected or newly ready engine can serve again: read this device once more.
  const offInfo = env.engine.info.subscribe(() => unavailable && start(false));
  start(false);
  return () => {
    ac.abort();
    offAccounts();
    offInfo();
    end();
    read = undefined;
    people.dispose();
  };
}
