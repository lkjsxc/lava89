// The people only relay copies name, as ordinary person rows (face, name, about, Follow). Profiles come from the
// `people` source 32 at a time, the most it takes; Show more adds the next 32. Each Follow is the reader's own
// press on the existing follow action, one person and one signed list edit at a time: nothing here follows in bulk.
import type { Subscription } from '../engine/client.ts';
import { applyOps } from '../engine/ops.ts';
import type { PersonRow, Row } from '../engine/protocol.ts';
import { dayOf } from '../shared/format.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import type { Candidate } from './follow-care-model.ts';
import { renderPerson } from './rows.ts';
import type { ViewEnv } from './view-def.ts';

const PAGE = 32;
export type CarePeople = ReturnType<typeof createCarePeople>;

export function createCarePeople(env: ViewEnv, owner: HTMLElement) {
  const list = h('div', { class: 'fc-people' });
  const more = h('button', { class: 'btn fc-more', type: 'button', 'data-f': 'fc-more' });
  const el = h('div', null, list, more);
  let found: readonly Candidate[] = [];
  let shown = 0;
  const rows = new Map<string, PersonRow>(); // bound: the shown candidates
  const drawn = new Map<string, { row?: PersonRow; el: HTMLElement }>(); // bound: as `rows`
  const subs: Subscription[] = []; // bound: one per page of 32
  const close = (): void => {
    for (const sub of subs.splice(0)) sub.close();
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
    list.replaceChildren(...found.slice(0, shown).map(item));
    const rest = Math.min(PAGE, found.length - shown);
    more.hidden = rest <= 0; // absent-by-state: nothing more to show
    more.textContent = t('fc.more', { count: rest });
  };
  const page = (from: number): void => {
    const authors = found.slice(from, from + PAGE).map((c) => c.pubkey);
    if (!authors.length) return;
    let batch: readonly Row[] = [];
    const update = (next: readonly Row[]): void => {
      batch = next;
      for (const r of batch) if (r.kind === 'person') rows.set(r.author.pubkey, r);
      draw();
    };
    const sub = env.engine.open(
      { source: 'people', authors, account: env.engine.me() || undefined },
      { rows: update, patch: (ops) => update(applyOps(batch, ops)) },
      owner,
    );
    sub.window('top', 0, authors.length);
    sub.visible(true);
    subs.push(sub);
  };
  more.addEventListener('click', () => {
    page(shown);
    shown = Math.min(found.length, shown + PAGE);
    draw();
  });
  return {
    el,
    /** The candidates of one finished read; the same people again keep their rows and pages. */
    show(next: readonly Candidate[]): void {
      const same =
        next.length === found.length && next.every((c, i) => c.pubkey === found[i]?.pubkey);
      found = next;
      if (same) return void (found.length && draw());
      close();
      rows.clear();
      drawn.clear();
      shown = Math.min(PAGE, found.length);
      page(0);
      draw();
    },
    dispose: close,
  };
}
