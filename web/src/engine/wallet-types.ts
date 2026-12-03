// Native NIP-60/61 wallet. No proof, secret, ciphertext or private key crosses this boundary.
import type { Author, Millis, Pubkey } from './protocol.ts';

export type WalletError =
  | 'signer-refused'
  | 'signer-missing'
  | 'signer-timeout'
  | 'unsupported'
  | 'offline'
  | 'network'
  | 'invalid-event'
  | 'invalid-mint'
  | 'invalid-recipient'
  | 'insufficient-funds'
  | 'no-common-mint'
  | 'fee-limit'
  | 'quote-expired'
  | 'address-not-found'
  | 'address-range'
  | 'address-mismatch'
  | 'address-unanswered'
  | 'invalid-invoice'
  | 'invoice-expired'
  | 'invoice-no-amount'
  | 'invoice-network'
  | 'payment-failed'
  | 'conflict'
  | 'interrupted'
  | 'limit'
  | 'internal';
export type WalletPhase = 'signed-out' | 'loading' | 'needs-setup' | 'ready' | 'partial' | 'failed';
export type WalletMint = {
  readonly url: string;
  readonly unit: string;
  /** Only NUT-07 UNSPENT proofs count here; state checked, not signature or solvency verified. */
  readonly available: number;
  readonly pending: number;
  readonly unverified: number;
  readonly spent: number;
  readonly verification: 'checking' | 'verified' | 'failed' | 'not-checked';
  readonly error?: WalletError;
};
export type WalletActivity = {
  readonly id: string;
  readonly at: Millis;
  readonly direction: 'in' | 'out';
  readonly amount: number;
  readonly unit: string;
  readonly redeemed: readonly string[];
  readonly method?: 'lightning';
  readonly status?: 'expired' | 'pending';
  readonly fee?: number;
  readonly recipient?: Pubkey;
};
export type WalletNutzapInfo = {
  readonly phase: 'missing' | 'ready' | 'mismatch' | 'invalid';
  readonly pubkey?: Pubkey;
  readonly relays: readonly string[];
  readonly mints: readonly { readonly url: string; readonly units: readonly string[] }[];
};
export type WalletCommand =
  | { readonly type: 'refresh' }
  | { readonly type: 'nutzap-quote'; readonly recipient: Pubkey }
  | {
      readonly type: 'setup';
      readonly mints: readonly string[];
      readonly relays: readonly string[];
      /** Omit to preflight; echo the one-use preview approval only after explicit mint trust. */
      readonly confirm?: string;
    }
  | { readonly type: 'receive'; readonly mint: string; readonly amount: number }
  | { readonly type: 'redeem'; readonly event: string }
  | { readonly type: 'withdraw-address'; readonly address: string }
  | {
      readonly type: 'withdraw-address-quote';
      readonly address: string;
      readonly amount: number;
      readonly comment: string;
    }
  | { readonly type: 'withdraw-quote'; readonly invoice: string }
  | { readonly type: 'withdraw'; readonly operation: string }
  | { readonly type: 'deposit'; readonly mint: string; readonly amount: number }
  | { readonly type: 'check'; readonly operation: string }
  | {
      readonly type: 'send';
      readonly recipient: Pubkey;
      readonly amount: number;
      readonly unit: string;
      readonly event?: string;
      readonly comment?: string;
      /** Explicit upper bound on the input fee in sat; omission permits zero fee only. */
      readonly maxFee?: number;
    }
  | { readonly type: 'retry'; readonly operation: string };
export type WalletIncoming = {
  readonly event: string;
  readonly sender: Pubkey;
  readonly author?: Author;
  readonly at: Millis;
  readonly mint: string;
  readonly unit: 'sat';
  readonly amount: number;
  readonly phase: 'unverified' | 'pending' | 'redeemed';
};
export type WalletJournal = {
  readonly operation: string;
  readonly event: string;
  readonly mint: string;
  readonly amount: number;
  readonly phase: 'prepared' | 'stored' | 'publishing';
};
export type WalletWithdrawAddress = {
  readonly input: string;
  readonly domain: string;
  readonly callback: string;
  readonly metadata: string;
  readonly description: string;
  readonly minMsat: number;
  readonly maxMsat: number;
  readonly commentAllowed: number;
  readonly expiresAt: Millis;
};
export type WalletWithdrawQuote = {
  readonly operation: string;
  readonly quoteId: string;
  readonly mint: string;
  readonly invoice: string;
  readonly amount: number;
  readonly networkFee: number;
  readonly mintFee: number;
  readonly expiresAt: Millis;
  readonly invoiceExpiresAt: Millis;
  readonly description?: string | null;
  readonly affordable: boolean;
};
export type WalletOperation = {
  readonly id: string;
  readonly type:
    | 'refresh'
    | 'nutzap-quote'
    | 'setup'
    | 'receive'
    | 'redeem'
    | 'send'
    | 'retry'
    | 'deposit'
    | 'withdraw-address'
    | 'withdraw-address-quote'
    | 'withdraw-quote'
    | 'withdraw'
    | 'check';
  readonly phase:
    | 'queued'
    | 'discovering'
    | 'signing'
    | 'checking'
    | 'awaiting-trust'
    | 'awaiting-payment'
    | 'pending'
    | 'swapping'
    | 'publishing'
    | 'complete'
    | 'failed'
    | 'interrupted'
    | 'unsupported';
  readonly error?: WalletError;
  /** Only an engine-issued retry ID may be retried, never replay a money-moving command. */
  readonly retryable: boolean;
  readonly invoice?: string;
  readonly quote?: {
    readonly operation: string;
    readonly mint: string;
    readonly amount: number;
    readonly invoice: string;
    readonly expiresAt: Millis;
  };
  readonly withdrawQuote?: WalletWithdrawQuote;
  readonly withdrawAddress?: WalletWithdrawAddress;
  readonly addressDomain?: string;
  readonly fee?: number;
  readonly paymentEvent?: string;
  readonly nutzapQuote?: {
    readonly recipient: Pubkey;
    readonly balance: number;
    readonly maxAmount: number;
  };
  readonly sendTarget?: {
    readonly event: string;
    readonly recipient: Pubkey;
    readonly amount: number;
    readonly comment?: string;
  };
  readonly journal?: WalletJournal;
  readonly event?: string;
  /** Status in the order of the proposed mint addresses. */
  readonly setupMints?: readonly {
    readonly phase: 'checking' | 'ready' | 'problem';
    readonly error?: WalletError;
  }[];
  readonly setupProgress?: { readonly saved: number; readonly total: number };
  readonly setupPreview?: {
    readonly approval: string;
    readonly expiresAt: Millis;
    readonly mints: readonly {
      readonly url: string;
      readonly keysets: readonly string[];
      readonly keyFingerprint: string;
    }[];
    readonly relays: readonly string[];
  };
};
export type WalletState = {
  readonly account?: Pubkey;
  readonly phase: WalletPhase;
  readonly setup: 'unknown' | 'missing' | 'configured' | 'invalid';
  readonly discovery: 'loading' | 'complete' | 'partial';
  readonly error?: WalletError;
  readonly mints: readonly WalletMint[];
  readonly activity: readonly WalletActivity[];
  readonly nutzapInfo: WalletNutzapInfo;
  readonly operations: readonly WalletOperation[];
  readonly incoming?: readonly WalletIncoming[];
  readonly setupRelays?: readonly string[];
};
export type WalletClient = {
  /** Watch the active account only. Close releases the engine lease. */
  watch(account: Pubkey, receive: (state: WalletState) => void): { close(): void };
  /** Account-bound command. The operation ID is opaque and unique. */
  command(account: Pubkey, command: WalletCommand): string;
};
