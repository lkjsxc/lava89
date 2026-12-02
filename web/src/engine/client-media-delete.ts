// Advisory eligibility mirrors the Worker; only the Worker authorizes actual requests.
import type { Engine } from './client-api.ts';
import type {
  Media,
  MediaDeleteCapability,
  MediaDeleteProtocol,
  MediaDeleteResult,
  ServerRow,
} from './protocol.ts';

export type { MediaDeleteCapability, MediaDeleteResult } from './protocol.ts';

export type MediaDeleteEligibility = {
  eligible: boolean;
  reason?: 'no-hash' | 'unsupported-host' | 'invalid-url';
  host: string | null;
  sha256: string | null;
  protocol: MediaDeleteProtocol | null;
};
type Server = string | Pick<ServerRow, 'url' | 'protocol'>;
const validHash = (hash: unknown): hash is string =>
  typeof hash === 'string' && /^[0-9a-f]{64}$/.test(hash);
function mediaUrl(raw: string): URL | null {
  try {
    const url = new URL(raw);
    return raw.length <= 2048 &&
      url.protocol === 'https:' &&
      url.hostname &&
      !url.username &&
      !url.password &&
      !url.hash
      ? url
      : null;
  } catch {
    return null;
  }
}
const canonical = (url: URL): string | null =>
  /\/([0-9a-f]{64})(?:\.[a-zA-Z0-9]{1,16})?$/.exec(url.pathname)?.[1] ?? null;
const knownNip96 = (url: URL): boolean => ['nostr.build', 'nostrcheck.me'].includes(url.hostname);
function matchesServer(url: URL, server: Server): boolean {
  const parsed = mediaUrl(typeof server === 'string' ? server : server.url);
  if (!parsed || url.origin !== parsed.origin) return false;
  const prefix = parsed.pathname.replace(/\/+$/, '');
  return url.pathname === prefix || url.pathname.startsWith(`${prefix}/`);
}
export function inspectMediaDelete(
  media: Media,
  configuredServers: readonly Server[] = [],
): MediaDeleteEligibility {
  const url = mediaUrl(media.url);
  const out: MediaDeleteEligibility = {
    eligible: false,
    host: url?.host ?? null,
    sha256: null,
    protocol: null,
  };
  if (!url) return { ...out, reason: 'invalid-url' };
  const path = canonical(url);
  const hash = media.sha256 === undefined ? path : media.sha256;
  if (!validHash(hash) || (path && path !== hash)) return { ...out, reason: 'no-hash' };
  out.sha256 = hash;
  const servers = configuredServers.filter((server) => matchesServer(url, server));
  const nip96 =
    knownNip96(url) ||
    servers.some((server) => typeof server !== 'string' && server.protocol === 'nip96');
  if (!nip96 && path === hash) return { ...out, eligible: true, protocol: 'blossom' };
  if (
    nip96 ||
    servers.some((server) =>
      typeof server === 'string'
        ? !['blossom.band', 'blossom.primal.net'].includes(url.hostname)
        : server.protocol !== 'blossom',
    )
  )
    return { ...out, eligible: true, protocol: 'nip96' };
  return { ...out, reason: 'unsupported-host' };
}

export function mediaDeleteCapability(
  engine: Pick<Engine, 'me' | 'accounts' | 'accountState'>,
): MediaDeleteCapability {
  const phase = engine.accountState?.get().phase;
  if (phase === 'loading' || phase === 'failed') return phase;
  const account = engine.accounts.get().accounts.find((a) => a.author.pubkey === engine.me());
  if (!account) return 'signed-out';
  if (account.signer === 'none') return 'read-only';
  return account.locked ? 'locked' : 'writable';
}

export async function deleteMedia(engine: Engine, media: Media): Promise<MediaDeleteResult> {
  const { host, protocol, sha256, reason } = inspectMediaDelete(media);
  const failure = (status: MediaDeleteResult['status'], detail?: string): MediaDeleteResult => ({
    ok: false,
    status,
    host,
    protocol,
    sha256,
    reason: detail,
  });
  const capability = mediaDeleteCapability(engine);
  if (capability !== 'writable') return failure(capability);
  if (!sha256 || !host) return failure('unsupported', reason);
  // An opaque URL may be eligible through the account's Worker-owned configured
  // list. The client never grants that authority or performs discovery itself.
  try {
    const result = await engine.act({ a: 'media.delete', as: engine.me(), url: media.url, sha256 });
    if (result.mediaDelete) return result.mediaDelete;
    switch (result.error?.code) {
      case 'signed-out':
        return failure('signed-out');
      case 'read-only':
        return failure('read-only');
      case 'signer-missing':
        return failure('locked');
      case 'signer-refused':
      case 'signer-timeout':
        return failure('signer-rejected');
      case 'unsupported':
        return failure('unsupported');
      default:
        return failure('failed', result.error?.code);
    }
  } catch {
    return failure('failed');
  }
}
