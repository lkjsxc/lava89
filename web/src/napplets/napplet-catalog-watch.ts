import type { Engine } from '../engine/client.ts';
import type { NappletManifest } from '../engine/protocol.ts';
import { nappletRead } from './napplet-reads.ts';

/** One person's napplets: a single-author manifest read, bounded like the catalog's. */
export function watchAuthorNapplets(
  engine: Engine,
  author: string,
  update: (results: readonly NappletManifest[]) => void,
  owner: HTMLElement,
): () => void {
  const key = engine.me();
  return nappletRead(
    engine,
    {
      source: 'custom',
      account: key || undefined,
      applet: {
        filter: { kinds: [35129, 15129], authors: [author], limit: 64 },
        events: true,
        manifests: true,
      },
    },
    64,
    (rows) =>
      update(
        rows.flatMap((row) => (row.kind === 'applet-event' && row.manifest ? [row.manifest] : [])),
      ),
    owner,
  );
}

export function watchNappletCatalog(
  engine: Engine,
  update: (results: readonly NappletManifest[], followed: ReadonlySet<string>) => void,
  owner: HTMLElement,
) {
  let follows: (() => void) | undefined;
  let manifests: (() => void) | undefined;
  let discovery: ReturnType<typeof setTimeout> | undefined;
  let active = false;
  let account = '';
  let authors = '';
  const release = (): void => {
    clearTimeout(discovery);
    discovery = undefined;
    follows?.();
    manifests?.();
    follows = manifests = undefined;
    authors = '';
  };
  const refresh = (): void => {
    const key = active && (engine.info.get()?.version ?? 0) >= 24 ? engine.me() : '';
    if (key === account) return;
    account = key;
    release();
    update([], new Set());
    if (!key) return;
    follows = nappletRead(
      engine,
      { source: 'following', account: key, pubkey: key },
      600,
      (rows) => {
        // Include the reader even when the follow list is empty or contains self.
        const followed = rows
          .flatMap((row) =>
            row.kind === 'person' && row.author.pubkey !== key ? [row.author.pubkey] : [],
          )
          .sort();
        const next = [key, ...followed].slice(0, 240);
        const joined = next.join(',');
        if (joined === authors) return;
        authors = joined;
        clearTimeout(discovery);
        manifests?.();
        manifests = undefined;
        const filter = { kinds: [35129, 15129], authors: next, limit: 64 };
        // A transient launcher visit or successive follow projections should not
        // spend a visible relay slot before the reader settles on the catalog.
        discovery = setTimeout(() => {
          discovery = undefined;
          manifests = nappletRead(
            engine,
            { source: 'custom', account: key, applet: { filter, events: true, manifests: true } },
            64,
            (rows) =>
              update(
                rows.flatMap((row) =>
                  row.kind === 'applet-event' && row.manifest ? [row.manifest] : [],
                ),
                new Set(next.slice(1)),
              ),
            owner,
          );
        }, 200);
      },
    );
  };
  const offAccount = engine.accounts.subscribe(refresh);
  const offReady = engine.info.subscribe(refresh);
  return {
    visible(on: boolean): void {
      active = on;
      refresh();
    },
    dispose(): void {
      offAccount();
      offReady();
      release();
    },
  };
}
