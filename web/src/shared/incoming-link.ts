import type { Engine } from '../engine/client.ts';
import { t } from './i18n.ts';
import { type NostrLink, nostrLinkPath } from './nostr-link.ts';
import { type PublicTabKind, tabLinkResult } from './tab-link.ts';

function incomingNostrLink(path: string): NostrLink | undefined {
  // Browsers substitute the escaped web+nostr: URI for %s in the manifest.
  // The engine still validates the resulting NIP-19 pointer.
  if (path.startsWith('/nostr:')) {
    try {
      const decoded = decodeURIComponent(path.slice('/nostr:'.length));
      if (/^web\+nostr:/i.test(decoded))
        return nostrLinkPath(`/nostr:${decoded.slice('web+nostr:'.length)}`);
    } catch {
      return;
    }
  }
  // Prefixed links preserve the original raw identifier for Worker validation.
  const [, route, ref] = /^\/(n|p|a)\/([a-zA-Z0-9]{1,5000})\/?$/.exec(path) ?? [];
  if (ref && (route === 'n' || route === 'p' || route === 'a')) return { route, ref };
  return nostrLinkPath(path);
}

export type LinkedView =
  | 'profile'
  | 'thread'
  | 'custom'
  | 'napplet'
  | 'calendar-event'
  | 'follow-pack';

export async function linkedView(
  engine: Pick<Engine, 'act'>,
  link: NostrLink,
  report: (text: string) => void,
): Promise<LinkedView | undefined> {
  const { ref, route, openPath } = link;
  if (openPath && route === 'n') return 'napplet';
  const result = await engine.act({ a: 'link.check', route, ref });
  if (result.ok && route === 'a' && result.id) {
    const kind = result.id.split(':', 1)[0];
    if (kind === '0') return 'profile';
    if (kind === '31890') return 'custom';
    if (kind === '15129' || kind === '35129') return 'napplet';
    if (kind === '31922' || kind === '31923') return 'calendar-event';
    if (kind === '39089') return 'follow-pack';
  }
  if (openPath) return 'napplet';
  if (!result.ok) {
    report(t(result.error?.code === 'rejected' ? 'link.invalid' : 'link.failed'));
    return;
  }
  return route === 'p' ? 'profile' : 'thread';
}

/** Share fields are plain text, never parsed as HTML or automatically published. */
export function sharedText(search: string): string {
  const params = new URLSearchParams(search);
  return [
    ...new Set(
      ['title', 'text', 'url'].map((key) => params.get(key) ?? '').filter((s) => s.trim()),
    ),
  ].join('\n');
}

async function accountReady(engine: Pick<Engine, 'accountState'>): Promise<void> {
  const account = engine.accountState;
  if (account?.get().phase !== 'loading') return;
  await new Promise<void>((resolve) => {
    const unsubscribe = account.subscribe(({ phase }) => {
      if (phase === 'loading') return;
      unsubscribe();
      resolve();
    });
  });
}

export async function openIncomingLink(
  engine: Pick<Engine, 'act' | 'accountState'>,
  open: (kind: LinkedView, ref: string) => void | Promise<void>,
  report: (text: string) => void,
  openApp?: (
    kind: 'compose' | 'notifications' | 'messages' | PublicTabKind,
    state?: object,
  ) => void | Promise<void>,
  pushPath?: string,
): Promise<void> {
  const { pathname, search, hash, href } = location;
  const path = pushPath ?? pathname;
  const clearLaunchUrl = (): void => {
    if (!pushPath && (path !== '/' || search || hash) && location.href === href)
      history.replaceState(null, '', '/');
  };
  // Browser history can restore a launch URL left by an earlier document. Only
  // a new navigation or a live push click carries an open request.
  if (!pushPath) {
    const navigation = performance.getEntriesByType?.('navigation')[0] as
      | PerformanceNavigationTiming
      | undefined;
    if (navigation?.type === 'reload' || navigation?.type === 'back_forward')
      return clearLaunchUrl();
  }
  if (path === '/share' || path === '/post' || path === '/notifications' || path === '/messages') {
    await accountReady(engine);
    if (path === '/share') await openApp?.('compose', { text: sharedText(search), shared: true });
    else
      await openApp?.(
        path === '/post' ? 'compose' : path === '/messages' ? 'messages' : 'notifications',
      );
  } else if (path.startsWith('/t/')) {
    const result = await engine.act({
      a: 'link.check',
      route: 't',
      ref: path + (pushPath ? '' : search),
    });
    const tab = result.ok ? tabLinkResult(result.id) : undefined;
    if (!tab) report(t('feed.failed'));
    else {
      await accountReady(engine);
      await openApp?.(tab.kind, tab.state);
    }
  } else if (path !== '/') {
    const link = incomingNostrLink(path);
    if (!link) report(t('link.invalid'));
    else {
      const kind = await linkedView(engine, link, report);
      if (kind) {
        await accountReady(engine);
        await open(kind, link.ref);
      }
    }
  }
  clearLaunchUrl();
}
