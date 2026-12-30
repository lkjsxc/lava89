// Where else a failed attachment can go: the reader's own media servers first, then the known ones that are not in
// their list. The server that just failed is not offered here; Retry is its button.
import type { ServerRow } from '../engine/protocol.ts';
import { hostOf } from '../shared/address.ts';
import { t } from '../shared/i18n.ts';
import { SERVER_CHOICES } from '../shared/media-servers.ts';
import { type MenuItem, openMenu } from '../wm/menus.ts';
import { watchList } from './lists.ts';
import type { ViewEnv } from './registry.ts';

export function createServerChoice(env: ViewEnv) {
  let rows: readonly ServerRow[] = [];
  let loaded = false;
  let off: (() => void) | undefined;
  return {
    watch(): void {
      off ??= watchList(env, 'media-servers', (list, ready) => {
        rows = list.filter((r): r is ServerRow => r.kind === 'server');
        loaded ||= ready;
      });
    },
    open(anchor: HTMLElement, failed: string | undefined, pick: (server: string) => void): void {
      const tried = failed && hostOf(failed);
      const own = rows.filter((r) => hostOf(r.url) !== tried);
      const known = SERVER_CHOICES.filter(
        (url) => hostOf(url) !== tried && !rows.some((r) => hostOf(r.url) === hostOf(url)),
      );
      const items: MenuItem[] = [
        ...own.map((r) => ({
          label: hostOf(r.url),
          sub: r.checked && !r.ok ? t('upload.failedBefore') : undefined,
          run: () => pick(r.url),
        })),
        ...(loaded && known.length
          ? [{ label: t('upload.notListed'), disabled: true, sep: own.length > 0, run() {} }]
          : []),
        ...known.map((url) => ({ label: hostOf(url), run: () => pick(url) })),
      ];
      openMenu(env.layer, anchor, items, { end: true });
    },
    dispose: (): void => off?.(),
  };
}
