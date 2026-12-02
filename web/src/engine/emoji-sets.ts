// Data-only helpers for the public custom-emoji catalog. The engine resolves and validates references.
import type { ActResult, ActWatch, Engine } from './client-api.ts';
import type { EmojiDiscoveryRow, Pubkey, Query, Row } from './protocol.ts';

export const emojiSetQuery = (account?: Pubkey, reference?: string): Query => ({
  source: 'emoji-sets',
  ...(account ? { account } : {}),
  ...(reference !== undefined ? { ref: reference } : {}),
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
