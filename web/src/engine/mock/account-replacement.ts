import type { AccountReplacement, Action, Failure, ToEngine } from '../protocol.ts';
import type { Core } from './engine.ts';

export function createMockAccountReplacement(
  core: Core,
  complete: (req: string, error: Failure['code'] | null) => void,
) {
  const asked = new Set<string>(); // Bound by outstanding extension sign-ins.
  let pending:
    | (AccountReplacement & { signer: 'extension' | 'remote'; active: string; ready: number })
    | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  const clear = () => {
    clearTimeout(expiry);
    pending = undefined;
    core.post({ t: 'account.replacement', replacement: null });
  };
  const apply = (pubkey: string, signer: 'extension' | 'remote') =>
    signer === 'extension' ? core.who.extension(pubkey) : core.who.remote(pubkey);
  const offer = (req: string, pubkey: string, signer: 'extension' | 'remote') => {
    if (!core.who.list().some((row) => row.signer === 'local' && row.author.pubkey === pubkey))
      return complete(req, apply(pubkey, signer));
    const token = crypto.randomUUID();
    pending = { token, pubkey, signer, active: core.me(), ready: Date.now() + 5000 };
    core.post({ t: 'account.replacement', replacement: { pubkey, token } });
    clearTimeout(expiry);
    expiry = setTimeout(clear, 120_000);
    complete(req, 'account-replacement');
  };
  return {
    discover(req: string, discover: (id: string) => void) {
      if (asked.size >= 32) return complete(req, 'too-large');
      asked.add(req);
      discover(req);
    },
    publicKey(message: Extract<ToEngine, { t: 'publicKey' }>) {
      if (!asked.delete(message.req)) return;
      if (message.pubkey) offer(message.req, message.pubkey, 'extension');
      else complete(message.req, message.error ?? 'signer-missing');
    },
    signIn(req: string, action: Extract<Action, { a: 'account.add' }>) {
      core.later(action.how === 'key' && action.key.startsWith('bunker') ? 700 : 120, () => {
        if (action.how === 'key' && !action.key.includes('refuse')) {
          const pubkey = /^bunker:\/\/([0-9a-f]{64})(?:\?|\/|$)/i.exec(action.key)?.[1];
          if (pubkey) return offer(req, pubkey.toLowerCase(), 'remote');
        }
        complete(req, core.who.add(action));
      });
    },
    finish(req: string, action: Extract<Action, { a: 'account.replace' }>) {
      if (!pending || pending.token !== action.token) return complete(req, 'cancelled');
      const { pubkey, signer, active, ready } = pending;
      clear();
      if (!action.accept) return complete(req, null);
      if (
        Date.now() < ready ||
        core.me() !== active ||
        !core.who.list().some((a) => a.author.pubkey === pubkey && a.signer === 'local')
      )
        return complete(req, 'cancelled');
      complete(req, apply(pubkey, signer));
    },
    dispose: () => clearTimeout(expiry),
  };
}
