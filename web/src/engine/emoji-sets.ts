// Data-only helpers for the public custom-emoji catalog. The engine resolves and validates references.
import type { ActResult, ActWatch, Engine } from './client-api.ts';
import type {
  Author,
  EmojiDiscoveryRow,
  EmojiSetDraft,
  EmojiSetScope,
  Pubkey,
  Query,
  Row,
} from './protocol.ts';

export const emojiSetQuery = (
  account?: Pubkey,
  reference?: string,
  scope?: EmojiSetScope,
): Query => ({
  source: 'emoji-sets',
  ...(account ? { account } : {}),
  ...(reference !== undefined ? { ref: reference } : {}),
  ...(scope ? { scope } : {}),
});

export function isEmojiDiscoveryRow(row: Row): row is EmojiDiscoveryRow {
  return row.kind === 'emojiSet' && 'emojis' in row && 'saved' in row;
}

/** Each word must occur somewhere in the set's title, identifier, author or shortcode. */
export function filterEmojiSets(
  rows: readonly EmojiDiscoveryRow[],
  text: string,
): EmojiDiscoveryRow[] {
  const words = text
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.replace(/^:|:$/g, ''));
  return rows.filter((row) => {
    const fields = [
      row.title,
      row.identifier,
      row.description ?? '',
      row.author.name,
      row.author.pubkey,
      row.author.npub,
      row.author.nip05 ?? '',
      ...row.emojis.map((emoji) => emoji.code),
    ].map((field) => field.toLowerCase());
    return words.every((word) => fields.some((field) => field.includes(word)));
  });
}

export type EmojiSetCapability =
  | 'writable'
  | 'signed-out'
  | 'read-only'
  | 'locked'
  | 'loading'
  | 'failed';
export function emojiSetCapability(
  engine: Pick<Engine, 'accounts' | 'accountState'>,
): EmojiSetCapability {
  const phase = engine.accountState?.get().phase;
  if (phase === 'loading' || phase === 'failed') return phase;
  const { active, accounts } = engine.accounts.get();
  if (!active) return 'signed-out';
  const account = accounts.find((entry) => entry.author.pubkey === active);
  if (!account || account.signer === 'none') return 'read-only';
  return account.locked ? 'locked' : 'writable';
}

/** A save is not a relay acceptance until the existing act result/delivery says so. */
export function setEmojiSetSaved(
  engine: Engine,
  reference: string,
  saved: boolean,
  watch?: ActWatch,
): Promise<ActResult> {
  const capability = emojiSetCapability(engine);
  if (capability !== 'writable') {
    return Promise.resolve({
      t: 'result',
      req: '',
      ok: false,
      error: {
        code:
          capability === 'signed-out'
            ? 'signed-out'
            : capability === 'failed' || capability === 'loading'
              ? 'internal'
              : 'read-only',
      },
    });
  }
  return engine.act(
    { a: 'emoji.edit', as: engine.me(), change: { type: 'set', reference }, on: saved },
    watch,
  );
}

/** Creator counts are counts of the retained catalog rows, not relay totals. */
export function emojiSetCreators(
  rows: readonly EmojiDiscoveryRow[],
): { author: Author; count: number }[] {
  const groups = new Map<Pubkey, { author: Author; count: number }>();
  for (const row of rows) {
    const group = groups.get(row.author.pubkey);
    if (group) group.count++;
    else groups.set(row.author.pubkey, { author: row.author, count: 1 });
  }
  return [...groups.values()].sort(
    (a, b) => b.count - a.count || a.author.pubkey.localeCompare(b.author.pubkey),
  );
}

/** An explicit coordinate allows the membership step to target exactly the authored set. */
export function newEmojiSetIdentifier(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 64)
    .replace(/^-+|-+$/g, '');
  return `${slug || 'emoji-set'}-${crypto.randomUUID()}`;
}

export type EmojiSetWrite = {
  readonly address: string;
  readonly publication: ActResult;
  /** Present when a separate membership write was attempted. Never implies atomic delivery. */
  readonly membership?: ActResult;
};
function denied(engine: Engine): ActResult | undefined {
  const capability = emojiSetCapability(engine);
  if (capability === 'writable') return;
  return {
    t: 'result',
    req: '',
    ok: false,
    error: {
      code:
        capability === 'signed-out'
          ? 'signed-out'
          : capability === 'loading' || capability === 'failed'
            ? 'internal'
            : 'read-only',
    },
  };
}
function changedAccount(): ActResult {
  return { t: 'result', req: '', ok: false, error: { code: 'read-only' } };
}

/** Publish, then optionally save membership. Keep both delivery results for partial failure/retry. */
export async function saveOwnEmojiSet(
  engine: Engine,
  draft: EmojiSetDraft,
  save = false,
  watch?: ActWatch,
  membershipWatch?: ActWatch,
): Promise<EmojiSetWrite> {
  const as = engine.me();
  const identifier = draft.identifier ?? newEmojiSetIdentifier(draft.title);
  const address = `30030:${as}:${identifier}`;
  const publication =
    denied(engine) ??
    (await engine.act(
      { a: 'emoji.set', as, change: { type: 'save', draft: { ...draft, identifier } } },
      watch,
    ));
  if (!publication.ok || !save) return { address, publication };
  const membership =
    engine.me() !== as
      ? changedAccount()
      : await setEmojiSetSaved(engine, address, true, membershipWatch);
  // Existing membership is a successful no-op for this composite helper.
  return {
    address,
    publication,
    membership:
      membership.error?.code === 'emoji-duplicate'
        ? { t: 'result', req: membership.req, ok: true }
        : membership,
  };
}

/** Delete own coordinate and remove its membership, if present/unknown. */
export async function deleteOwnEmojiSet(
  engine: Engine,
  row: Pick<EmojiDiscoveryRow, 'address' | 'saved' | 'membershipKnown'>,
  watch?: ActWatch,
  membershipWatch?: ActWatch,
): Promise<EmojiSetWrite> {
  const as = engine.me();
  const address = row.address;
  const publication =
    denied(engine) ??
    (await engine.act(
      { a: 'emoji.set', as, change: { type: 'delete', reference: address } },
      watch,
    ));
  if (!publication.ok || (row.membershipKnown && !row.saved)) return { address, publication };
  const membership =
    engine.me() !== as
      ? changedAccount()
      : await setEmojiSetSaved(engine, address, false, membershipWatch);
  return { address, publication, membership };
}
