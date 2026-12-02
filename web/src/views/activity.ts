import { mountFeed } from './feed.ts';
import type { ViewEnv } from './registry.ts';

export { activityRow } from './activity-row.ts';

/** Activity is an ordinary feed; its finite activity channel is adapted to a window subscription. */
export function mountActivity(el: HTMLElement, env: ViewEnv): () => void {
  el.classList.add('activity');
  return mountFeed(el, env, 'activity');
}
