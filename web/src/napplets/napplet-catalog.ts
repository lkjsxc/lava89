import type { Engine } from '../engine/client.ts';
import type { AppletEvent, Author, NappletManifest } from '../engine/protocol.ts';
import { both, type Key, t } from '../shared/i18n.ts';
import { knownPerson } from '../shared/people.ts';
import { kv } from '../shared/storage.ts';
import { plainName } from '../views/parts.ts';
import type { Choice } from '../wm/launcher.ts';
import { finiteNappletRead, nappletRead, type Selector } from './napplet-reads.ts';
import {
  bundledNappletId,
  type NappletTab,
  bundledNappletTitles as titles,
} from './napplet-tab-target.ts';

type Bundle = { event: AppletEvent; reference: string; html?: string };
declare const __NAPPLET_BUNDLE__: Readonly<Record<string, Bundle>>;
const bundles = typeof __NAPPLET_BUNDLE__ === 'undefined' ? {} : __NAPPLET_BUNDLE__;
const published = {
  'lava-lamp': 'napplet.lavaLamp',
  'rain-pond': 'napplet.rainPond',
  aurora: 'napplet.aurora',
  'firefly-garden': 'napplet.fireflyGarden',
  timer: 'napplet.timer',
} as const;
const kinds = [35129, 15129, 5129];
const SAVED = 'saved-napplets';

export const builtinNapplet = (id: string | undefined, reference?: string): Bundle | undefined => {
  if (bundledNappletId(id)) return bundles[id];
  if (reference)
    return Object.values(bundles).find((bundle) => bundle.html && bundle.reference === reference);
};

export const reactionBundle = (c: Choice): AppletEvent | undefined => {
  const { id, ref } = (c.state ?? {}) as NappletTab;
  return (id ? bundles[id] : Object.values(bundles).find((b) => b.reference === ref))?.event;
};

export const builtinNappletTitle = (id: string | undefined): string | undefined =>
  bundledNappletId(id) ? t(titles[id]) : undefined;

const saved = (): readonly NappletManifest[] => {
  const value = kv.get(SAVED);
  return Array.isArray(value) ? value.slice(0, 64) : [];
};
export const savedCount = (): number => saved().length;
export const watchSavedNapplets = (updated: () => void): (() => void) =>
  kv.onChanged((key) => {
    if (key === SAVED) updated();
  });

export const nappletName = (manifest: NappletManifest): string =>
  manifest.title || manifest.identifier || manifest.id.slice(0, 10);
const identity = (manifest: NappletManifest): string => manifest.reference;
export const nappletSaved = (manifest: NappletManifest): boolean =>
  saved().some((entry) => identity(entry) === identity(manifest));
export function saveNapplet(manifest: NappletManifest, keep: boolean): boolean {
  const next = saved().filter((entry) => identity(entry) !== identity(manifest));
  if (keep && next.length >= 64) return false;
  return kv.durably(SAVED, keep ? [manifest, ...next] : next);
}

/** Every napplet the reader can open: lava89's own, the saved ones and the catalog results, saved ones first.
 * New tab shows one row (`nappletsRow`); Napplet Home and tab search list these. */
export function nappletChoices(discovered: readonly NappletManifest[] = []): Choice[] {
  const pick = (
    title: string,
    hint: string,
    author: string,
    state: NappletTab,
    word?: Key,
    entry?: NappletManifest,
  ): Choice => ({
    kind: 'napplet',
    section: 'napplets',
    title,
    hint,
    author,
    state: { ...state, title },
    saved: entry ? nappletSaved(entry) : false,
    manifest: entry,
    search:
      `${both('napplet.section')} ${title} ${hint} ${author} ${word ? both(word) : ''} ${entry?.tags?.join(' ') ?? ''}`.toLowerCase(),
  });
  const records = new Map<string, NappletManifest>(); // 64 saved and at most 64 results from one discovery window.
  for (const entry of [...saved(), ...discovered]) records.set(identity(entry), entry);
  const bundled = new Set(
    Object.values(bundles).flatMap(({ event, reference }) => [event.id, reference]),
  );
  const list = [
    ...Object.entries(titles).flatMap(([id, word]) => {
      const entry = builtinNapplet(id);
      return entry ? [pick(t(word), entry.event.content, 'lava89', { id }, word)] : [];
    }),
    ...Object.entries(published).flatMap(([id, word]) => {
      const entry = bundles[id];
      return entry
        ? [pick(t(word), entry.event.content, 'lava89', { ref: entry.reference }, word)]
        : [];
    }),
    ...[...records.values()]
      .filter((entry) => !bundled.has(entry.id) && !bundled.has(entry.reference))
      .map((entry) => {
        return pick(
          nappletName(entry),
          entry.description,
          plainName(personOf(entry.author)),
          { ref: entry.shareReference ?? entry.reference },
          undefined,
          entry,
        );
      }),
  ];
  return [...list.filter((c) => c.saved), ...list.filter((c) => !c.saved)];
}

/** New tab's single Napplets row: the saved count is its hint. */
export function nappletsRow(): Choice {
  const n = savedCount();
  const hint = n ? t('napplets.saved', { n }) : t('napplets.hint');
  return {
    kind: 'napplets',
    title: t('napplet.section'),
    hint,
    search:
      `${both('napplet.section')} ${both('napplets.home')} ${both('napplets.hint')} napplet napplets`.toLowerCase(),
  };
}

export function pastedNapplet(value: string): string | undefined {
  let candidate = value.trim().replace(/^nostr:/i, '');
  if (candidate.startsWith('https://')) {
    const url = URL.canParse(candidate) ? new URL(candidate) : undefined;
    const [, ref] = /^\/open\/([a-z0-9]+)\/?$/i.exec(url?.pathname ?? '') ?? [];
    candidate = ref ?? '';
  }
  return /^(naddr|nevent)1[a-z0-9]{1,4970}$/i.test(candidate) ? candidate : undefined;
}

export async function findNapplet(
  engine: Engine,
  ref: string,
  signal: AbortSignal,
  owner: HTMLElement,
): Promise<{ event: AppletEvent; shareReference?: string } | null | undefined> {
  const route = /^naddr1/i.test(ref) ? 'a' : 'n';
  const check = await engine.act({ a: 'link.check', route, ref });
  if (signal.aborted) return;
  if (!check.ok) return check.error?.code === 'rejected' ? null : undefined;
  if (!check.id) return null;
  let filter: Selector;
  if (route === 'a') {
    const [, kind, author, id] = /^(15129|35129):([a-f0-9]{64}):(.*)$/s.exec(check.id) ?? [];
    if (!kind || !author || (kind === '35129' && !id)) return null;
    filter = { kinds: [Number(kind)], authors: [author], ...(id ? { '#d': [id] } : {}), limit: 1 };
  } else filter = { kinds, ids: [check.id], limit: 1 };
  return finiteNappletRead(
    engine,
    {
      source: 'custom',
      account: engine.me() || undefined,
      ref,
      applet: { filter, events: true, manifests: true },
    },
    1,
    signal,
    ([row]) => {
      if (row?.kind === 'applet-event' && row.event)
        return { event: row.event, shareReference: row.manifest?.shareReference };
    },
    route === 'a',
    owner,
  );
}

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

/** Someone by key: their profile when known, else the person the app shows while a name is on its way
 * (a short key). Never the whole key. */
export const personOf = (pubkey: string): Author =>
  knownPerson(pubkey) ?? { pubkey, npub: '', name: '' };

/** The publisher key of lava89's own napplets, which carry no author key. */
export const LAVA89 = 'lava89';

export function watchNappletCatalog(
  engine: Engine,
  update: (results: readonly NappletManifest[]) => void,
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
    update([]);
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
