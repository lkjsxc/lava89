// Zap notifications as the Worker shapes them (crates/lava89-core/src/engine/wire/notifications.rs): every zap row
// carries its verified receipt, whose target says whether it zapped an event or the reader's profile. An event zap
// names the zapped event as `sourceId` with one exact `zap` context link and draws it in full as `source` (an article
// is not a note, so it has no `target`); a profile zap names no event at all. Fixed review data, no real events.
import type {
  Author,
  EventContextLink,
  NotificationRow,
  ZapReceipt,
  ZapTarget,
} from '../protocol.ts';
import { MISSING_NOTE_ID } from './activity.ts';
import { byHandle } from './people.ts';
import { noteRow } from './rows.ts';
import type { World } from './world.ts';

const MIN = 60_000;
type Draft = Omit<NotificationRow, 'kind' | 'key'>;

function receipt(
  target: ZapTarget,
  sender: Author,
  at: number,
  sats: number,
  me: string,
): ZapReceipt {
  const id = `${sender.pubkey.slice(0, 32)}${at.toString(16).padStart(32, '0')}`.slice(0, 64);
  return {
    id,
    createdAt: at,
    target,
    sender: { k: 'public', pubkey: sender.pubkey },
    recipient: me,
    amountMsat: String(sats * 1000),
    verification: 'provider-authorized',
    recipientProfile: me,
    providerEndpoint: 'https://ln.example/.well-known/lnurlp/me',
    providerObservedAt: at,
    verifiedAt: at,
  };
}

/** The receipt and source id an older fixture zap row lacks, from the note it already names. */
export function zapFields(row: Draft, me: string): Partial<Draft> {
  if (row.type !== 'zap' || row.zapReceipt) return {};
  const id = row.sourceId ?? row.target?.id;
  const sender = row.actors[0];
  if (!sender) return {};
  const target: ZapTarget = id ? { k: 'event', id } : { k: 'profile', pubkey: me };
  return { sourceId: id, zapReceipt: receipt(target, sender, row.at, row.sats ?? 0, me) };
}

/** A zap of the reader's article, one of their profile, one nobody could verify, and one of a note that is not here. */
export function zapNotifications(w: World, me: string): Draft[] {
  const at = (min: number): number => w.base - min * MIN;
  const article = w.notes.find((n) => n.eventKind === 30023 && n.by.author.pubkey === me);
  const rows: Draft[] = [];
  const zap = (
    handle: string,
    min: number,
    sats: number,
    target: ZapTarget,
    more: Partial<Draft>,
  ) => {
    const actor = byHandle(handle).author;
    rows.push({
      type: 'zap',
      actors: [actor],
      others: 0,
      at: at(min),
      sats,
      zapReceipt: receipt(target, actor, at(min), sats, me),
      unread: true,
      ...more,
    });
  };
  zap('mio', 2, 39, { k: 'profile', pubkey: me }, {});
  const doubtful = receipt({ k: 'profile', pubkey: me }, byHandle('sam').author, at(3), 5000, me);
  zap('sam', 3, 5000, doubtful.target as ZapTarget, {
    zapReceipt: { ...doubtful, verification: 'unverified' },
    unread: false,
  });
  if (article) {
    const link: EventContextLink = {
      id: article.id,
      relation: 'zap',
      state: 'ok',
      note: {
        ...noteRow(w, article, { me, reposts: false, embedded: true }),
        quotes: [],
        replyTo: undefined,
        repostedBy: undefined,
      },
    };
    zap(
      'kenji',
      4,
      1111,
      { k: 'event', id: article.id },
      { sourceId: article.id, eventContext: [link], source: noteRow(w, article, { me }) },
    );
  }
  const missing: EventContextLink = { id: MISSING_NOTE_ID, relation: 'zap', state: 'missing' };
  zap(
    'yuki',
    12,
    21,
    { k: 'event', id: MISSING_NOTE_ID },
    { sourceId: MISSING_NOTE_ID, eventContext: [missing] },
  );
  return rows;
}
