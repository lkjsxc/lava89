import type { Engine } from '../engine/client.ts';
import { pastedNapplet } from '../napplets/napplet-catalog.ts';
import { t } from './i18n.ts';
import { type NostrLink, nostrLinkPath } from './nostr-link.ts';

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

export type LinkedView = 'profile' | 'thread' | 'custom' | 'napplet';

export async function linkedView(
  engine: Pick<Engine, 'act'>,
  link: NostrLink,
  report: (text: string) => void,
): Promise<LinkedView | undefined> {
  const result = await engine.act({ a: 'link.check', ...link });
  if (!result.ok) {
    report(t(result.error?.code === 'rejected' ? 'link.invalid' : 'error.internal'));
    return;
  }
  if (link.route === 'p') return 'profile';
  return link.route === 'a' && result.id?.startsWith('31890:') ? 'custom' : 'thread';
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
  open: (kind: LinkedView, ref: string) => void,
  report: (text: string) => void,
  openApp?: (
    kind: 'compose' | 'notifications' | 'messages',
    state?: { text: string; shared: true },
  ) => void,
  pushPath?: string,
): Promise<void> {
  const { pathname, search, hash, href } = location;
  const path = pushPath ?? pathname;
  if (path === '/share' || path === '/post' || path === '/notifications' || path === '/messages') {
    await accountReady(engine);
    if (path === '/share') openApp?.('compose', { text: sharedText(search), shared: true });
    else
      openApp?.(path === '/post' ? 'compose' : path === '/messages' ? 'messages' : 'notifications');
  } else if (path.startsWith('/open/')) {
    const ref = pastedNapplet(path.slice('/open/'.length).replace(/\/$/, ''));
    if (ref) {
      await accountReady(engine);
      open('napplet', ref);
    } else report(t('link.invalid'));
  } else if (path !== '/') {
    const link = incomingNostrLink(path);
    if (!link) report(t('link.invalid'));
    else {
      const kind = await linkedView(engine, link, report);
      if (kind) {
        await accountReady(engine);
        open(kind, link.ref);
      }
    }
  }
  if (!pushPath && (path !== '/' || search || hash) && location.href === href)
    history.replaceState(null, '', '/');
}
