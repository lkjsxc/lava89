import type { WalletState } from '../wallet-types.ts';

const empty: WalletState = {
  phase: 'signed-out',
  setup: 'unknown',
  discovery: 'loading',
  mints: [],
  activity: [],
  nutzapInfo: { phase: 'missing', relays: [], mints: [] },
  operations: [],
};
export function walletFixtures(account: string): Record<string, WalletState> {
  const base: WalletState = {
    ...empty,
    account,
    phase: 'ready',
    setup: 'configured',
    discovery: 'complete',
    mints: [
      {
        url: 'https://mint.example',
        unit: 'sat',
        available: 1280,
        pending: 16,
        unverified: 0,
        spent: 32,
        verification: 'verified',
      },
      {
        url: 'https://second.example',
        unit: 'sat',
        available: 0,
        pending: 0,
        unverified: 64,
        spent: 0,
        verification: 'failed',
        error: 'network',
      },
    ],
    activity: [
      {
        id: 'mock-in',
        at: 1796252400000,
        direction: 'in',
        amount: 1024,
        unit: 'sat',
        redeemed: ['mock-nutzap'],
      },
      {
        id: 'mock-out',
        at: 1796251800000,
        direction: 'out',
        amount: 128,
        unit: 'sat',
        redeemed: [],
      },
    ],
    nutzapInfo: {
      phase: 'ready',
      pubkey: 'a'.repeat(64),
      relays: ['wss://relay.example'],
      mints: [{ url: 'https://mint.example', units: ['sat'] }],
    },
  };
  return {
    incoming: {
      ...base,
      incoming: [
        {
          event: 'b'.repeat(64),
          sender: 'c'.repeat(64),
          at: 1796252400000,
          mint: 'https://mint.example',
          unit: 'sat',
          amount: 64,
          phase: 'unverified',
        },
        {
          event: 'd'.repeat(64),
          sender: 'c'.repeat(64),
          at: 1796252300000,
          mint: 'https://mint.example',
          unit: 'sat',
          amount: 16,
          phase: 'redeemed',
        },
      ],
    },
    redeemPending: {
      ...base,
      incoming: [
        {
          event: 'b'.repeat(64),
          sender: 'c'.repeat(64),
          at: 1796252400000,
          mint: 'https://mint.example',
          unit: 'sat',
          amount: 64,
          phase: 'pending',
        },
      ],
      operations: [
        {
          id: 'mock-redeem',
          type: 'redeem',
          phase: 'interrupted',
          retryable: true,
          error: 'interrupted',
          journal: {
            operation: 'b'.repeat(64),
            event: 'b'.repeat(64),
            mint: 'https://mint.example',
            amount: 64,
            phase: 'stored',
          },
        },
      ],
    },
    signedOut: empty,
    loading: { ...empty, account, phase: 'loading' },
    setup: { ...empty, account, phase: 'needs-setup', setup: 'missing', discovery: 'complete' },
    setupTrust: {
      ...empty,
      account,
      phase: 'needs-setup',
      setup: 'missing',
      discovery: 'complete',
      operations: [
        {
          id: 'setup-preview',
          type: 'setup',
          phase: 'awaiting-trust',
          retryable: false,
          setupPreview: {
            approval: 'mock-approval',
            expiresAt: 1796252400000,
            mints: [
              {
                url: 'https://mint.example',
                keysets: ['0000000000000001'],
                keyFingerprint: 'a'.repeat(64),
              },
            ],
            relays: ['wss://relay.example', 'wss://second.example'],
          },
        },
      ],
    },
    setupComplete: { ...base, mints: [], activity: [] },
    ready: base,
    partial: {
      ...base,
      phase: 'partial',
      discovery: 'partial',
      nutzapInfo: { ...base.nutzapInfo, phase: 'mismatch' },
    },
    refreshing: {
      ...base,
      mints: base.mints.map((m) => ({ ...m, verification: 'checking' as const })),
      operations: [{ id: 'op-0', type: 'refresh', phase: 'checking', retryable: false }],
    },
    noMints: { ...base, mints: [], activity: [], nutzapInfo: empty.nutzapInfo },
    failed: { ...empty, account, phase: 'failed', error: 'signer-refused' },
    working: {
      ...base,
      operations: [
        {
          id: 'op-1',
          type: 'receive',
          phase: 'awaiting-payment',
          retryable: false,
          invoice: 'mock-invoice',
        },
        { id: 'op-2', type: 'redeem', phase: 'publishing', retryable: false },
        { id: 'op-3', type: 'send', phase: 'interrupted', retryable: true, error: 'interrupted' },
        { id: 'op-4', type: 'setup', phase: 'failed', retryable: false, error: 'signer-refused' },
      ],
    },
  };
}
