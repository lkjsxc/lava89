// External launches reuse targets; ordinary in-app opens can still create independent tabs.
// Layouts sync instance IDs, not view state. A fingerprint of a public link lets another
// device recognize the launch tab without copying its private local view state.
import { kindOf } from '../views/registry.ts';

export type LaunchState = { ref: string } | { text: string; shared: true };
type Held = {
  ref?: string;
  text?: string;
  shared?: boolean;
  media?: unknown[];
  quote?: unknown;
  replyTo?: unknown;
};
type Match = { tab: string; seed?: true };

export const blankPost = (s: Held): boolean =>
  !String(s.text ?? '').trim() &&
  !(Array.isArray(s.media) && s.media.length) &&
  !s.quote &&
  !s.replyTo;

export async function launchReferenceId(kind: string, ref: string): Promise<string | undefined> {
  // Only link identifiers reach here. Never fingerprint shared draft text.
  try {
    const digest = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(ref.toLowerCase()),
    );
    return `${kind}~launch-${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
  } catch {
    return undefined; // local state matching still works in a context without Web Crypto
  }
}

export function matchLaunch(
  tabs: readonly string[],
  kind: string,
  state: LaunchState | undefined,
  held: (tab: string) => object,
  preferred?: string,
): Match | undefined {
  const candidates = tabs.filter((tab) => kindOf(tab) === kind);
  if (!state) return candidates[0] ? { tab: candidates[0] } : undefined;
  if ('ref' in state) {
    const local = candidates.find((tab) => {
      const ref = (held(tab) as Held).ref;
      return typeof ref === 'string' && ref.toLowerCase() === state.ref.toLowerCase();
    });
    if (local) return { tab: local };
    if (preferred && candidates.includes(preferred)) {
      // A synced instance may have no local target yet. Never overwrite a populated view
      // (for example, a napplet may have resolved its original link to a share reference).
      return { tab: preferred, ...(!(held(preferred) as Held).ref ? { seed: true as const } : {}) };
    }
    return;
  }
  const same = candidates.find((tab) => {
    const old = held(tab) as Held;
    return old.shared && old.text === state.text;
  });
  if (same) return { tab: same };
  // As with the ordinary quote/share composer, only an empty Post may receive new text.
  // The synced layout does not carry the text or a hash of it.
  const free = candidates.find((tab) => blankPost(held(tab) as Held));
  return free ? { tab: free, seed: true } : undefined;
}
