// The `zaps` source in the mock world: explicitly mock view models, never injected into the real engine.
// Like the engine, it lists confirmed zaps and reports the others as a count (zapEvidence.unverified); the reader's own
// flow lists them marked, as when their wallet server cannot be asked.
import type { Query, ZapEvidence, ZapFlowRow } from '../protocol.ts';
import { byHandle, FOLLOWING } from './people.ts';
import type { World } from './world.ts';
import { mockZap, zapLink } from './zap-acts.ts';

type Spec = readonly [
  from: string | 'anonymous' | 'private',
  to: string,
  sats: number,
  minutes: number,
  comment?: string,
  ofNote?: boolean,
  confirmed?: boolean,
];
const SPECS: readonly Spec[] = [
  ['taro', 'aoi', 2100, 1, 'いい写真！', true, true],
  ['sam', 'komorebi', 500, 4, 'thanks for the relay tips', true, true],
  ['anonymous', 'mio', 10000, 7, undefined, undefined, false],
  ['komorebi', 'sakura', 210, 12, 'おつかれさま', true, true],
  ['lena', 'priya', 21, 18, undefined, true, false],
  ['marco', 'hiroshi', 100000, 26, 'Uptime hero', undefined, true],
  ['private', 'kenji', 1000, 33, undefined, true, false],
  ['akane', 'yuki', 69, 41, 'ねむいの、わかる', true, true],
  [
    'ichiro',
    'ada',
    5000,
    55,
    'A long comment to see how the row wraps when someone writes more than a line about why they zapped.',
    true,
    true,
  ],
  ['priya', 'lena', 1, 70, undefined, undefined, false],
  ['kenji', 'taro', 4200, 95, '🍵', true, true],
  ['yuki', 'komorebi', 300, 130, 'ありがとう', undefined, false],
];

const hex = (n: number): string => n.toString(16).padStart(64, 'e');
const person = (handle: string) => byHandle(handle).author;

type Mock = ZapFlowRow & { readonly confirmed: boolean };

function scoped(w: World | undefined, q: Query, me: string): Mock[] {
  const base = w?.base ?? 0;
  const rows = SPECS.map(([from, to, sats, minutes, comment, ofNote, confirmed], i): Mock => {
    const named = from !== 'anonymous' && from !== 'private';
    const at = base - minutes * 60000;
    // A post of theirs when the world has one; the others show a zapped post that is not here.
    const theirs = w?.notes.find((n) => n.by.author.pubkey === person(to).pubkey);
    const target = ofNote ? (theirs?.id ?? hex(i + 1)) : person(to).pubkey;
    const link = w && zapLink(w, target, me);
    const zap = { target, msat: String(sats * 1000), at, comment };
    return {
      kind: 'zap',
      key: `mock-zap-flow-${i}`,
      at,
      ...(named && w ? { act: mockZap(w, { ...zap, actor: person(from) }, me) } : {}),
      amountMsat: String(sats * 1000),
      ...(named ? { sender: person(from) } : { anonymous: from }),
      recipient: person(to),
      ...(comment ? { comment } : {}),
      ...(link ? { eventContext: [link] } : {}),
      confirmed: confirmed ?? false,
    };
  });
  const involves = (keys: ReadonlySet<string>) => (r: ZapFlowRow) =>
    keys.has(r.recipient.pubkey) || (r.sender !== undefined && keys.has(r.sender.pubkey));
  if (q.show === 'me') return me ? rows.filter(involves(new Set([me]))) : [];
  if (q.show === 'following') return me ? rows.filter(involves(FOLLOWING)) : [];
  return rows;
}

export function zapFlow(w: World, q: Query, me: string): ZapFlowRow[] {
  return scoped(w, q, me)
    .filter((r) => r.confirmed || q.show === 'me')
    .map(({ confirmed, act, ...row }) =>
      confirmed ? { ...row, ...(act ? { act } : {}) } : { ...row, unverified: true as const },
    );
}

export const zapFlowEvidence = (q: Query): ZapEvidence => ({
  phase: 'ready',
  unverified:
    q.show === 'me' ? 0 : scoped(undefined, q, q.account ?? '').filter((r) => !r.confirmed).length,
});
