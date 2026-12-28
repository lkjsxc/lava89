// Public client contracts; existing importers may continue importing them from client.ts.

import type { Signal } from '../shared/signal.ts';
import type { createArticleClient } from './client-articles.ts';
import type { AvatarClient } from './client-avatars.ts';
import type { createCheckClient } from './client-check.ts';
import type { createDmClient } from './client-dm.ts';
import type { createSignerAuthClient } from './client-signer-auth.ts';
import type { createStorageClient } from './client-storage.ts';
import type { createZapClient } from './client-zaps.ts';
import type { SignerWait } from './extension-wait.ts';
import type {
  Account,
  Action,
  Anchor,
  Delivery,
  EngineConfig,
  EngineStats,
  FromEngine,
  PatchOp,
  Pubkey,
  Query,
  Row,
  SubState,
  Timeline,
} from './protocol.ts';
export type SubHandlers = {
  /** Verified first arrival after the current live wire EOSE; never a replay. */
  live?(id: string): void;
  rows(rows: readonly Row[], atTop: boolean, atBottom: boolean): void;
  patch(ops: readonly PatchOp[]): void;
  fresh?(count: number, ownHead: boolean): void;
  timeline?(timeline: Timeline): void;
  timeWindow?(window: Extract<FromEngine, { t: 'timeWindow' }>): void;
  state?(state: SubState): void;
};
export type Subscription = {
  readonly id: string;
  near(ids: readonly string[]): void;
  references?(ids: readonly string[]): void;
  reading?(key: string | null): void;
  retryHistory?(): void;
  window(
    anchor: Anchor,
    before: number,
    after: number,
    liveAbove?: boolean,
    headThrough?: string,
  ): void;
  /** Whether its tab is in front (the engine may pause what is not). */
  visible(on: boolean): void;
  close(): void;
};
export type ActResult = Extract<FromEngine, { t: 'result' }> & { windowManaged?: boolean };
export type ActWatch = {
  uploadSignal?: AbortSignal;
  zapSignal?: AbortSignal;
  deliverySignal?: AbortSignal;
  signerSignal?: AbortSignal;
  signerWait?(stage: SignerWait): void;
  postTiming?(stage: 'dispatch' | 'signerRequest' | 'signerCall' | 'signerReply'): void;
  progress?(sent: number, total: number, detail?: Extract<FromEngine, { t: 'progress' }>): void;
  delivery?(relays: readonly Delivery[]): void;
  signed?(id: string): void;
  fallback?(): void;
};
export type Accounts = { readonly accounts: readonly Account[]; readonly active?: Pubkey };
/** Account loading is separate from capability readiness and retained account rows. */
export type AccountState =
  | { readonly phase: 'loading' | 'ready' }
  | { readonly phase: 'failed'; readonly error: { readonly code: 'internal' } };
export type Engine = {
  readonly actionWindows?: Pick<
    ReturnType<typeof import('./client-action-window.ts').createActionWindows>,
    'rows' | 'cancel' | 'dismiss'
  > & { retry(req: string): void };
  readonly wallet?: import('./wallet-types.ts').WalletClient;
  readonly emojiHistory?: ReturnType<typeof import('./client-emoji.ts').createEmojiHistory>;
  readonly followCare?: Pick<
    ReturnType<typeof import('./client-follow-care.ts').createFollowCare>,
    'start'
  >;
  readonly trending?: Pick<
    ReturnType<typeof import('./client-trending.ts').createTrending>,
    'watch'
  >;
  readonly activity?: ReturnType<typeof import('./client-activity.ts').createActivity>;
  readonly noteOutbox?: ReturnType<typeof import('./client-note-outbox.ts').createNoteOutbox>;
  readonly napplets?: ReturnType<typeof import('./client-napplets.ts').createNappletClient>;
  readonly sync?: import('./client-sync.ts').SyncClient;
  readonly avatars: AvatarClient;
  readonly posting?: Pick<Signal<boolean>, 'get' | 'subscribe'>;
  readonly dm?: ReturnType<typeof createDmClient>;
  readonly check?: ReturnType<typeof createCheckClient>;
  readonly zaps?: ReturnType<typeof createZapClient>;
  /** The editor's preview: Markdown parsed by the engine (docs/articles.md). Absent from engines without it. */
  readonly articles?: ReturnType<typeof createArticleClient>;
  readonly signerAuth?: ReturnType<typeof createSignerAuthClient>;
  readonly storage?: ReturnType<typeof createStorageClient>;
  readonly accounts: Signal<Accounts>;
  readonly accountState?: Signal<AccountState>;
  readonly status: Signal<{ connected: number; wanted: number; offline: boolean }>;
  /** Which engine answered (`null` until it is ready). */
  readonly info: Signal<{ engine: string; version: number } | null>;
  /** The active account's pubkey ('' when signed out). */
  me(): Pubkey;
  /** Atomic initial visibility until the view calls visible(); omission keeps the existing public default. */
  open(
    query: Query,
    handlers: SubHandlers,
    owner?: HTMLElement,
    options?: { visible?: boolean; referenceViewport?: boolean },
  ): Subscription;
  act(action: Action, watch?: ActWatch): Promise<ActResult>;
  /** Shows (or hides again) a hidden note in the subscription that owns `from` (interface-hidden.md H3). */
  reveal?(from: Element, key: string, on: boolean): Promise<boolean>;
  /** What the engine measured about itself, now. Undefined: this engine did not answer (it keeps no statistics). */
  stats(): Promise<EngineStats | undefined>;
  configure(config: EngineConfig): void;
  dispose(): void;
};
