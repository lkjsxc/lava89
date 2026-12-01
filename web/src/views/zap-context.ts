import { applyOps } from '../engine/ops.ts';
import type { Author, Quote, Row } from '../engine/protocol.ts';
import { quoteCard } from './note-quote.ts';
import type { ViewEnv } from './registry.ts';

export function readZapContext(
  env: ViewEnv,
  id: string,
  node: HTMLElement,
  name: (value: Author) => void,
) {
  const account = env.engine.me() || undefined;
  let rows: readonly Row[] = [];
  let last = '';
  let fallback: Quote = { state: 'loading', id };
  const draw = (): void => {
    const row = rows.find((row) => row.kind === 'note' && row.id === id);
    let quote = fallback;
    if (row?.kind === 'note') {
      name(row.author);
      quote =
        row.hidden && !row.revealed
          ? { state: 'muted', id, reason: row.hidden.reason }
          : {
              state: 'ok',
              id,
              author: row.author,
              at: row.at,
              segments: row.segments,
              media: row.media,
              cw: row.cw,
              previews: row.previews,
            };
    }
    const signature = JSON.stringify(quote);
    if (signature !== last) {
      last = signature;
      node.replaceChildren(quoteCard(quote, env, id));
    }
  };
  draw();
  const sub = env.engine.open(
    { source: 'thread', id, account },
    {
      rows(next) {
        rows = next;
        draw();
      },
      patch(ops) {
        rows = applyOps(rows, ops);
        draw();
      },
      state(state) {
        fallback = {
          id,
          state:
            state.phase === 'failed' ? 'error' : state.phase === 'cache' ? 'loading' : 'missing',
        };
        draw();
      },
    },
  );
  sub.visible(true);
  return sub;
}
