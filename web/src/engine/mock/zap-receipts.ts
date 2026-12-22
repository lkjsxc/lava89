import type { ZapReceipt, ZapReceiptInput, ZapReceiptView, ZapTarget } from '../protocol.ts';
import type { Core } from './engine.ts';
import { SELF } from './people.ts';
import { hasVolume } from './volume.ts';

const PROVIDER = 'f'.repeat(64);
export function createMockZapReceiptBook(
  core: Core,
  person: (target: ZapTarget) => string | undefined,
) {
  const injected: ZapReceipt[] = []; // At most the latest 200 fixture payments.
  function page({ target, before, limit, paymentHashes }: ZapReceiptInput): ZapReceiptView {
    const pubkey = person(target);
    if (!pubkey)
      return { target, phase: 'failed', error: 'not-found', coverage: 'failed', page: null };
    const note = target.k === 'event' ? core.world.byId.get(target.id) : undefined;
    const added = injected.filter((row) => JSON.stringify(row.target) === JSON.stringify(target));
    const amount = added.reduce((total, row) => total + Number(row.amountMsat) / 1000, 0);
    const volume = hasVolume(core.world) && (note?.zaps ?? 0) > amount;
    const sats = volume ? amount + 70 * 21 : (note?.zaps ?? amount);
    const initial = sats - amount;
    const rows: ZapReceipt[] = volume
      ? Array.from({ length: 70 }, (_, i) => ({
          id: i.toString(16).padStart(64, 'c'),
          createdAt: (note?.at ?? core.now()) + (70 - i) * 60_000,
          target,
          sender:
            i % 3
              ? { k: 'anonymous' as const }
              : { k: 'public' as const, pubkey: SELF.author.pubkey },
          recipient: pubkey,
          provider: PROVIDER,
          amountMsat: '21000',
          verification: 'provider-authorized' as const,
          recipientProfile: 'b'.repeat(64),
          providerEndpoint: 'https://fixture.invalid/.well-known/lnurlp/mock',
          providerObservedAt: core.now(),
          verifiedAt: core.now(),
          ...(i % 3 ? {} : { author: SELF.author }),
        }))
      : initial > 0
        ? [
            {
              id: 'a'.repeat(64),
              createdAt: note?.at ?? core.now(),
              target,
              sender: { k: 'public' as const, pubkey: SELF.author.pubkey },
              recipient: pubkey,
              provider: PROVIDER,
              amountMsat: String(initial * 1000),
              verification: 'provider-authorized' as const,
              recipientProfile: 'b'.repeat(64),
              providerEndpoint: 'https://fixture.invalid/.well-known/lnurlp/mock',
              providerObservedAt: core.now(),
              verifiedAt: core.now(),
              author: SELF.author,
            },
          ]
        : [];
    const all = [...added, ...rows];
    const sorted = all
      .sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id))
      .filter((row) => {
        const at = Math.floor(row.createdAt / 1000);
        return !before || at < before.at || (at === before.at && row.id < before.id);
      });
    const shown = sorted.slice(0, limit);
    const last = shown.at(-1);
    const more = sorted.length > shown.length;
    return {
      target,
      phase: 'ready',
      error: null,
      coverage: note?.partial ? 'truncated' : 'observed',
      page: {
        target,
        rows: shown,
        matching: paymentHashes
          ? added.filter((row) => paymentHashes.includes(row.paymentHash ?? ''))
          : undefined,
        total: {
          amountMsat: String(sats * 1000),
          sats,
          receipts: rows.length + added.length,
          unverified: 0,
          phase: 'ready',
          limited: false,
        },
        cursor: more && last ? { at: Math.floor(last.createdAt / 1000), id: last.id } : null,
        more,
      },
    };
  }
  return {
    page,
    add(row: ZapReceipt) {
      injected.unshift(row);
      if (injected.length > 200) injected.pop();
    },
  };
}
