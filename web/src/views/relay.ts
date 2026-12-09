// A Relay tab: one relay on its own, apart from the reader's relays (docs/interface-relay.md). Its list is a feed of the
// notes that relay served, headed by what it says about itself (`relay-head.ts`).
import { t } from '../shared/i18n.ts';
import { ALL_RELAYS } from '../shared/tab-link.ts';
import { mountFeed } from './feed.ts';
import type { ViewEnv } from './registry.ts';

/** A feed of the relay's own notes, with the list one press away. The address is copied from the head (`relay-head.ts`). */
export function mountRelay(el: HTMLElement, env: ViewEnv): () => void {
  env.menu(() => [
    { label: t('relays.edit'), run: () => env.open('settings', { at: 'set.relayList' }) },
    { label: t('stats.allRelays'), run: () => env.open('stats', ALL_RELAYS) },
  ]);
  return mountFeed(el, env, 'relay');
}
