import type { Anchor, Row } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { rowTime } from './row-time.ts';

type Demand =
  | { origin: 'tail'; anchor: { key: string }; before: number; at: number }
  | { origin: 'rail'; anchor: Anchor; before: number; at: number; key?: string };
type Phase = 'loading' | 'loaded' | 'end' | 'failed';
const WAIT_MS = 12_000;
const LOADED_MS = 1000;

export function createFeedHistory(o: {
  enabled(): boolean;
  request(demand: Demand, retry: boolean): void;
  land(key: string): void;
}) {
  let demand: Demand | undefined;
  let phase: Phase | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let announcement: ReturnType<typeof setTimeout> | undefined;
  let loadedUntil = 0;
  let atEnd = false;
  const text = h('span', { role: 'status' });
  const retry = h('button', {
    class: 'btn',
    hidden: true,
    onclick: () => {
      if (demand) start(demand, true);
    },
  });
  const el = h('div', { class: 'feed-history muted', hidden: true }, text, retry);
  function paint(next?: Phase): void {
    el.hidden = next === undefined;
    if (next) el.dataset.phase = next;
    else delete el.dataset.phase;
    text.textContent = next ? t(`feed.history.${next}`) : '';
    retry.hidden = next !== 'failed';
    if (next === 'failed') retry.textContent = t('feed.history.retry');
  }
  function show(next?: Phase): void {
    phase = next;
    clearTimeout(announcement);
    const now = performance.now();
    if (next === 'loading' && loadedUntil > now) {
      announcement = setTimeout(() => paint(next), loadedUntil - now);
      return;
    }
    loadedUntil = next === 'loaded' ? now + LOADED_MS : 0;
    paint(next);
    if (next === 'loaded')
      announcement = setTimeout(() => show(atEnd ? 'end' : undefined), LOADED_MS);
  }
  function finish(next: Phase): void {
    clearTimeout(timer);
    if (phase !== next) show(next);
    if (next !== 'failed') demand = undefined;
  }
  function start(next: Demand, again = false): boolean {
    if (!o.enabled()) return false;
    if (phase === 'loading' && (next.origin === 'tail' || demand?.origin === 'rail')) return true;
    clearTimeout(timer);
    demand = next;
    show('loading');
    timer = setTimeout(() => finish('failed'), WAIT_MS);
    o.request(next, again);
    return true;
  }
  return {
    el,
    tail: (key: string, before: number, at: number) =>
      start({ origin: 'tail', anchor: { key }, before, at }),
    rail: (anchor: Anchor, before: number, at: number, key?: string) =>
      start({ origin: 'rail', anchor, before, at, key }),
    waiting: () => phase === 'loading',
    extending: () => phase === 'loading' && demand?.origin === 'rail',
    stalled() {
      if (phase === 'loading') finish('failed');
    },
    update(rows: readonly Row[], bottom: boolean) {
      if (!o.enabled()) return;
      atEnd = bottom && rows.some((row) => rowTime(row) > 0);
      if (!demand) {
        if (phase !== 'loaded' && (phase === 'end') !== atEnd) show(atEnd ? 'end' : undefined);
        return;
      }
      const key = demand.origin === 'tail' ? demand.anchor.key : demand.key;
      const at = demand.at;
      const index = key === undefined ? -1 : rows.findIndex((row) => row.key === key);
      const next = rows.find((row, i) => {
        const time = rowTime(row);
        return time > 0 && (index < 0 ? time < at : i > index);
      });
      if (next) {
        if (demand.origin === 'rail') o.land(next.key);
        finish('loaded');
      } else if (bottom) {
        if (demand.origin === 'rail') {
          const last = rows.findLast((row) => rowTime(row) > 0);
          if (last) o.land(last.key);
        }
        finish('end');
      }
    },
    reset(keepEnd = false) {
      if (!phase) return;
      clearTimeout(timer);
      if (!keepEnd) atEnd = false;
      demand = undefined;
      show(atEnd ? 'end' : undefined);
    },
  };
}
