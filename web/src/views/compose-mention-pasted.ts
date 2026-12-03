import type { Subscription } from '../engine/client.ts';
import type { Author, Row } from '../engine/protocol.ts';
import { personAddresses } from './person-address.ts';
import type { ViewEnv } from './registry.ts';

export function createPastedMentions(
  area: HTMLTextAreaElement,
  env: ViewEnv,
  drawPreview: () => void,
) {
  const pasted = new Map<string, { sub: Subscription; author?: Author }>(); // bound: 32 current addresses
  const releasePasted = (): void => {
    for (const item of pasted.values()) item.sub.close();
    pasted.clear();
  };
  const scanPasted = (): void => {
    if (!env.visible.get()) return;
    // The same standalone words the engine and a waiting draft treat as people; the engine validates each.
    const refs = new Set(
      personAddresses(area.value)
        .slice(0, 32)
        .map((a) => a.bech32),
    );
    for (const [ref, item] of pasted)
      if (!refs.has(ref)) {
        item.sub.close();
        pasted.delete(ref);
      }
    for (const ref of refs) {
      if (pasted.has(ref)) continue;
      const show = (rows: readonly Row[]): void => {
        const row = rows[0];
        const item = pasted.get(ref);
        if (item && row && 'author' in row && row.author) {
          item.author = row.author;
          drawPreview();
        }
      };
      const subscription = env.engine.open(
        { source: 'people', ref },
        { rows: show, patch: () => subscription.window('top', 0, 1) },
      );
      pasted.set(ref, { sub: subscription });
      subscription.window('top', 0, 1);
      subscription.visible(true);
    }
    drawPreview();
  };
  return { items: pasted, scan: scanPasted, release: releasePasted };
}
