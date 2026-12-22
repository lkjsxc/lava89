// The people only relay copies name, as ordinary person rows (face, name, about, Follow). Profiles come from the
// `people` source 32 at a time, the most it takes, through one subscription that Previous and Next move: the tab
// never holds more than one of the port's open queries, however many people the copies name. Each Follow is the
// reader's own press on the existing follow action, one person and one signed list edit at a time; everyone at once
// is the tab's own button (follow-care-draw.ts).
import type { Subscription } from '../engine/client.ts';
import { applyOps } from '../engine/ops.ts';
import type { PersonRow, Row } from '../engine/protocol.ts';
import { dayOf } from '../shared/format.ts';
import { h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import type { Candidate } from './follow-care-model.ts';
import { renderPerson } from './rows.ts';
import type { ViewEnv } from './view-def.ts';

const PAGE = 32;
export type CarePeople = ReturnType<typeof createCarePeople>;

export function createCarePeople(env: ViewEnv, owner: HTMLElement) {
  const list = h('div', { class: 'fc-people' });
  const pageButton = (word: Key, f: string): HTMLButtonElement =>
    h(
      'button',
      { class: 'btn fc-turn', type: 'button', 'data-f': f },
      t(word),
    ) as HTMLButtonElement;
  const prev = pageButton('fc.prev', 'fc-prev');
  const next = pageButton('fc.next', 'fc-next');
  const where = h('span', { class: 'fc-page' });
  const pager = h('div', { class: 'fc-pager' }, prev, where, next);
  const el = h('div', null, list, pager);
  let found: readonly Candidate[] = [];
  let from = 0;
  let rows = new Map<string, PersonRow>(); // bound: one page
  const drawn = new Map<string, { row?: PersonRow; el: HTMLElement }>(); // bound: one page
  let sub: Subscription | undefined;
  const close = (): void => {
    sub?.close();
    sub = undefined;
  };

  const evidence = (c: Candidate): HTMLElement =>
    h(
      'div',
      { class: 'fc-copies' },
      c.copies === 1
        ? t('fc.copies.one', { day: dayOf(c.newestS * 1000) })
        : t('fc.copies', { count: c.copies, day: dayOf(c.newestS * 1000) }),
    );
  const item = (c: Candidate): HTMLElement => {
    const row = rows.get(c.pubkey);
    const old = drawn.get(c.pubkey);
    if (old && old.row === row) return old.el;
    let node: HTMLElement;
    if (row) {
      node = renderPerson(row, env);
      node.querySelector('.pmain')?.append(evidence(c));
    }
    // Until the profile arrives: the row's shape, so nothing moves when it does.
    else
      node = h(
        'div',
        { class: 'person fc-wait' },
        h('span', { class: 'av fc-face' }),
        h('div', { class: 'pmain' }, h('div', { class: 'muted' }, '…'), evidence(c)),
      );
    drawn.set(c.pubkey, { row, el: node });
    return node;
  };
  const draw = (): void => {
    const to = Math.min(found.length, from + PAGE);
    list.replaceChildren(...found.slice(from, to).map(item));
    pager.hidden = found.length <= PAGE; // absent-by-state: one page holds everyone
    prev.disabled = from === 0;
    next.disabled = to >= found.length;
    const n = (v: number): string => v.toLocaleString();
    where.textContent = t('fc.page', { from: n(from + 1), to: n(to), total: n(found.length) });
  };
  const open = (): void => {
    close();
    rows = new Map();
    drawn.clear();
    const authors = found.slice(from, from + PAGE).map((c) => c.pubkey);
    if (!authors.length) return draw();
    let batch: readonly Row[] = [];
    const update = (next: readonly Row[]): void => {
      if (sub !== mine) return;
      batch = next;
      // The page shows the latest batch exactly: someone the source drops goes back to waiting.
      rows = new Map();
      for (const r of batch) if (r.kind === 'person') rows.set(r.author.pubkey, r);
      draw();
    };
    const mine = env.engine.open(
      { source: 'people', authors, account: env.engine.me() || undefined },
      { rows: update, patch: (ops) => update(applyOps(batch, ops)) },
      owner,
    );
    sub = mine;
    mine.window('top', 0, authors.length);
    mine.visible(true);
    draw();
  };
  const turn = (by: number): void => {
    const at = from + by;
    if (at < 0 || at >= found.length) return;
    from = at;
    open();
    // The new page starts at its first row, not where the last one ended.
    list.firstElementChild?.scrollIntoView?.({ block: 'nearest' });
  };
  prev.addEventListener('click', () => turn(-PAGE));
  next.addEventListener('click', () => turn(PAGE));
  return {
    el,
    /** The candidates of one finished read; the same people again keep their rows and page. */
    show(next: readonly Candidate[]): void {
      const same =
        next.length === found.length && next.every((c, i) => c.pubkey === found[i]?.pubkey);
      found = next;
      if (same) return void (found.length && draw());
      from = 0;
      open();
    },
    dispose: close,
  };
}
