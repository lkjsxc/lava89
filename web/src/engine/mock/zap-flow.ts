// The `zaps` source in the mock world: explicitly mock view models, never injected into the real engine.
import type { Query, ZapFlowRow } from '../protocol.ts';
import { byHandle, FOLLOWING } from './people.ts';
import type { World } from './world.ts';

type Spec = readonly [
  from: string | 'anonymous' | 'private',
  to: string,
  sats: number,
  minutes: number,
  comment?: string,
  snippet?: string,
  checked?: boolean,
];
const SPECS: readonly Spec[] = [
  ['taro', 'aoi', 2100, 1, 'いい写真！', '朝の光がきれいだった。', true],
  ['sam', 'komorebi', 500, 4, 'thanks for the relay tips', 'Relay list cleanup, part two.', true],
  ['anonymous', 'mio', 10000, 7, undefined, undefined, false],
  ['komorebi', 'sakura', 210, 12, 'おつかれさま', '今日もおつかれさま。', true],
  ['lena', 'priya', 21, 18, undefined, 'Reading NIP-57 again before bed.', false],
  ['marco', 'hiroshi', 100000, 26, 'Uptime hero', undefined, true],
  ['private', 'kenji', 1000, 33, undefined, 'Weekend build log.', false],
  ['akane', 'yuki', 69, 41, 'ねむいの、わかる', '日記。ねむい。', true],
  [
    'ichiro',
    'ada',
    5000,
    55,
    'A long comment to see how the row wraps when someone writes more than a line about why they zapped.',
    'Ported the parser to a smaller allocator.',
    true,
  ],
  ['priya', 'lena', 1, 70, undefined, undefined, false],
  ['kenji', 'taro', 4200, 95, '🍵', 'A quiet morning on the timeline.', true],
  ['yuki', 'komorebi', 300, 130, 'ありがとう', undefined, false],
];

const hex = (n: number): string => n.toString(16).padStart(64, 'e');
const person = (handle: string) => byHandle(handle).author;

export function zapFlow(w: World, q: Query, me: string): ZapFlowRow[] {
  const rows = SPECS.map(([from, to, sats, minutes, comment, snippet, checked], i): ZapFlowRow => {
    const named = from !== 'anonymous' && from !== 'private';
    return {
      kind: 'zap',
      key: `mock-zap-flow-${i}`,
      at: w.base - minutes * 60000,
      amountMsat: String(sats * 1000),
      ...(named ? { sender: person(from) } : { anonymous: from }),
      recipient: person(to),
      ...(comment ? { comment } : {}),
      ...(snippet ? { noteId: hex(i + 1), snippet } : {}),
      checked: checked ?? false,
    };
  });
  const involves = (keys: ReadonlySet<string>) => (r: ZapFlowRow) =>
    keys.has(r.recipient.pubkey) || (r.sender !== undefined && keys.has(r.sender.pubkey));
  if (q.show === 'me') return me ? rows.filter(involves(new Set([me]))) : [];
  if (q.show === 'following') return me ? rows.filter(involves(FOLLOWING)) : [];
  return rows;
}
