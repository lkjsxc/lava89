import type { WalletState } from '../wallet-types.ts';

export function walletSendFixtures(base: WalletState): Record<string, WalletState> {
  return {
    depositQuote: {
      ...base,
      operations: [
        {
          id: 'mock-deposit',
          type: 'deposit',
          phase: 'awaiting-payment',
          retryable: true,
          invoice: 'mock-invoice',
          quote: {
            operation: 'c'.repeat(64),
            mint: 'https://mint.example',
            amount: 100,
            invoice: 'mock-invoice',
            expiresAt: Date.now() + 300_000,
          },
        },
      ],
    },
    depositInterrupted: {
      ...base,
      operations: [
        {
          id: 'mock-deposit',
          type: 'deposit',
          phase: 'interrupted',
          retryable: true,
          error: 'interrupted',
          journal: {
            operation: 'c'.repeat(64),
            event: 'c'.repeat(64),
            mint: 'https://mint.example',
            amount: 100,
            phase: 'prepared',
          },
        },
      ],
    },
    depositComplete: {
      ...base,
      mints: base.mints.map((mint, i) =>
        i === 0 ? { ...mint, available: mint.available + 100 } : mint,
      ),
      operations: [{ id: 'mock-check', type: 'deposit', phase: 'complete', retryable: false }],
    },
    sendComplete: {
      ...base,
      mints: base.mints.map((mint, i) =>
        i === 0 ? { ...mint, available: mint.available - 21 } : mint,
      ),
      operations: [
        {
          id: 'mock-send',
          type: 'send',
          phase: 'complete',
          retryable: false,
          paymentEvent: 'd'.repeat(64),
        },
      ],
    },
    sendInterrupted: {
      ...base,
      operations: [
        {
          id: 'mock-send',
          type: 'send',
          phase: 'interrupted',
          retryable: true,
          error: 'interrupted',
          journal: {
            operation: 'e'.repeat(64),
            event: 'e'.repeat(64),
            mint: 'https://mint.example',
            amount: 21,
            phase: 'publishing',
          },
        },
      ],
    },
    sendNoCommon: {
      ...base,
      operations: [
        {
          id: 'mock-send',
          type: 'send',
          phase: 'failed',
          retryable: false,
          error: 'no-common-mint',
        },
      ],
    },
    depositExpired: {
      ...base,
      activity: [
        {
          id: 'expired',
          at: Date.now(),
          direction: 'in',
          amount: 0,
          unit: 'sat',
          redeemed: [],
          method: 'lightning',
          status: 'expired',
        },
        ...base.activity,
      ],
      operations: [
        {
          id: 'mock-deposit',
          type: 'deposit',
          phase: 'failed',
          error: 'quote-expired',
          retryable: false,
          quote: {
            operation: 'c'.repeat(64),
            mint: 'https://mint.example',
            amount: 100,
            invoice: 'mock-invoice',
            expiresAt: Date.now() - 60_000,
          },
        },
      ],
    },
    sendInsufficient: {
      ...base,
      operations: [
        {
          id: 'mock-send',
          type: 'send',
          phase: 'failed',
          error: 'insufficient-funds',
          retryable: false,
        },
      ],
    },
    sendFeeLimit: {
      ...base,
      operations: [
        { id: 'mock-send', type: 'send', phase: 'failed', error: 'fee-limit', retryable: false },
      ],
    },
  };
}
