// An article sent just before its page closed (docs/articles.md): the draft kept what was signed, and the next visit to
// Articles asks the author's relays for it. Only a version a relay served counts, not the copy on this device.
import { applyOps } from '../engine/ops.ts';
import type { Row } from '../engine/protocol.ts';
import type { ViewEnv } from './registry.ts';
import { listDrafts, recordPublished } from './write-store.ts';

/** The reader's newest articles are enough: what is looked for was sent moments before. */
const NEWEST = 60;

export function watchSending(env: ViewEnv, owner: HTMLElement): () => void {
  let close: (() => void) | undefined;
  const waiting = (as: string) =>
    listDrafts().flatMap((d) => (d.sending?.as === as ? [{ draft: d.id, ...d.sending }] : []));
  const look = (): void => {
    close?.();
    close = undefined;
    const me = env.engine.me();
    if (!me || !env.visible.get() || !waiting(me).length) return;
    let rows: readonly Row[] = [];
    const settle = (next: readonly Row[]): void => {
      rows = next;
      const served = new Set(
        rows.flatMap((r) => (r.kind === 'note' && r.article?.relayed ? [r.id] : [])),
      );
      for (const { draft, id, ...record } of waiting(me))
        if (served.has(id)) recordPublished(draft, record);
      if (!waiting(me).length) close?.();
    };
    const sub = env.engine.open(
      { source: 'profile', account: me, pubkey: me, show: 'articles' },
      { rows: settle, patch: (ops) => settle(applyOps(rows, ops)) },
      owner,
    );
    close = () => {
      close = undefined;
      sub.close();
    };
    sub.window('top', 0, NEWEST);
    sub.visible(true);
  };
  const offs = [env.visible.subscribe(look), env.engine.accounts.subscribe(look)];
  look();
  return () => {
    for (const off of offs) off();
    close?.();
  };
}
