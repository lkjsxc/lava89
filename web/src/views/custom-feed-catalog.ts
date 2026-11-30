import type { Engine, Subscription } from '../engine/client.ts';
import { applyOps } from '../engine/ops.ts';
import type { NoteRow, Query, Row, SubState } from '../engine/protocol.ts';
import { isFeed } from './custom-feed-form.ts';
import type { CustomTab } from './custom-feed-store.ts';

export const CUSTOM_SINCE = 22;

export function publishedTab(row: Row): CustomTab | undefined {
  if (row.kind !== 'note' || !row.customFeed) return;
  const { title, address, identifier, json } = row.customFeed;
  let expression: unknown;
  try {
    expression = JSON.parse(json);
  } catch {
    return;
  }
  if (!isFeed(expression)) return;
  return {
    id: `31890:${row.author.pubkey}:${identifier}`,
    title,
    address,
    identifier,
    customFeed: expression,
    publishedBy: row.author.pubkey,
  };
}

export function openCustomCatalog(
  engine: Engine,
  query: Omit<Query, 'source'>,
  read: (tabs: readonly CustomTab[]) => void,
  state?: (state: SubState) => void,
): Subscription {
  let rows: readonly Row[] = [];
  const draw = (): void => read(rows.flatMap((row) => publishedTab(row) ?? []));
  const sub = engine.open(
    { source: 'custom-feeds', ...query },
    {
      rows(next) {
        rows = next;
        draw();
      },
      patch(ops) {
        rows = applyOps(rows, ops);
        draw();
      },
      state,
    },
  );
  sub.visible(true);
  sub.window('top', 0, query.ref || query.id ? 1 : 100);
  return sub;
}

export async function publishCustomTab(
  engine: Engine,
  tab: CustomTab,
  signal: AbortSignal,
): Promise<CustomTab | undefined> {
  const account = engine.me();
  if (!account) return;
  const previous = account === tab.publishedBy ? tab.identifier : undefined;
  const identifier = previous && previous.length <= 64 ? previous : crypto.randomUUID();
  const result = await engine.act({
    a: 'publish',
    as: account,
    what: {
      k: 'customFeed',
      identifier,
      title: tab.title,
      feed: tab.customFeed,
    },
  });
  if (!result.ok || !result.id || signal.aborted) return;
  const id = result.id;
  return await new Promise((resolve) => {
    let sub: Subscription | undefined;
    const finish = (response?: CustomTab): void => {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      sub?.close();
      resolve(response);
    };
    const abort = (): void => finish();
    const timer = setTimeout(abort, 8000);
    signal.addEventListener('abort', abort, { once: true });
    sub = openCustomCatalog(engine, { account, id }, (tabs) => {
      const found = tabs[0];
      if (found) finish({ ...tab, address: found.address, identifier, publishedBy: account });
    });
  });
}

export function customFeedRef(row: NoteRow): string | undefined {
  return row.customFeed?.address;
}

export function watchCustomCatalog(
  engine: Engine,
  onRead: (tabs: readonly CustomTab[]) => void,
): { visible(on: boolean): void; dispose(): void } {
  let account = '';
  let visible = false;
  let sub: Subscription | undefined;
  const sync = (): void => {
    const next = visible && (engine.info.get()?.version ?? 0) >= CUSTOM_SINCE ? engine.me() : '';
    if (next === account) return;
    account = next;
    sub?.close();
    onRead([]);
    sub = account ? openCustomCatalog(engine, { account }, onRead) : undefined;
  };
  const off = engine.accounts.subscribe(sync);
  const offInfo = engine.info.subscribe(sync);
  return {
    visible(on) {
      visible = on;
      sync();
    },
    dispose() {
      off();
      offInfo();
      sub?.close();
    },
  };
}
