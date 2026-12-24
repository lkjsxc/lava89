// Two people can share a name, or the part of it a sentence has room for. Where the reader acts on one of them (which
// account posts, whose key goes, who a mention is for), the end of the key then follows the name.
import type { Author } from '../engine/protocol.ts';
import { saidName } from './parts.ts';

export const keyEnd = (a: Author): string => (a.npub || a.pubkey).slice(-4);
export function tellApart(a: Author, among: readonly Author[]): string {
  const said = saidName(a);
  return among.some((b) => b.pubkey !== a.pubkey && saidName(b) === said)
    ? `${said} (${keyEnd(a)})`
    : said;
}
