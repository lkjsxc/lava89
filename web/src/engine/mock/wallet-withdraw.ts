import type {
  WalletCommand,
  WalletOperation,
  WalletState,
  WalletWithdrawQuote,
} from '../wallet-types.ts';

type Emit = (state: WalletState, operation: WalletOperation) => void;
type Later = (fn: () => void) => void;
type Operation = (
  phase: WalletOperation['phase'],
  extra?: Partial<WalletOperation>,
) => WalletOperation;

function preview(base: WalletState, invoice: string, chosen: string): WalletWithdrawQuote {
  return {
    operation: 'f'.repeat(64),
    quoteId: 'mock-melt',
    mint: base.mints[0]?.url ?? 'https://mint.example',
    invoice,
    amount: chosen === 'withdrawOver' ? 100_000 : 21,
    networkFee: 3,
    mintFee: 1,
    expiresAt: Date.now() + (chosen === 'withdrawExpired' ? -1000 : 120_000),
    invoiceExpiresAt: Date.now() + 300_000,
    description: 'Fixture invoice',
    affordable: chosen !== 'withdrawOver',
  };
}
export function withdrawFixtures(base: WalletState): Record<string, WalletState> {
  const q = preview(base, 'mock-invoice', 'withdrawRecovery');
  return {
    withdrawRecovery: {
      ...base,
      operations: [
        {
          id: 'mock-withdraw',
          type: 'withdraw',
          phase: 'interrupted',
          retryable: true,
          error: 'interrupted',
          withdrawQuote: q,
          journal: {
            operation: q.operation,
            event: q.operation,
            mint: q.mint,
            amount: q.amount,
            phase: 'prepared',
          },
        },
      ],
    },
  };
}
export function handleWithdrawMock(
  cmd: WalletCommand,
  base: WalletState,
  chosen: string,
  op: Operation,
  emit: Emit,
  later: Later,
): boolean {
  if (cmd.type === 'withdraw-quote') {
    emit(base, op('checking'));
    later(() => {
      const error = (
        {
          withdrawInvalid: 'invalid-invoice',
          withdrawInvoiceExpired: 'invoice-expired',
          withdrawNoAmount: 'invoice-no-amount',
          withdrawNetwork: 'invoice-network',
        } as Record<string, WalletOperation['error']>
      )[chosen];
      emit(
        base,
        error
          ? op('failed', { error })
          : op('complete', { withdrawQuote: preview(base, cmd.invoice, chosen) }),
      );
    });
    return true;
  }
  if (cmd.type !== 'withdraw') return false;
  const q = base.operations.find(
    (o) => o.withdrawQuote?.operation === cmd.operation,
  )?.withdrawQuote;
  if (!q || q.expiresAt <= Date.now() || !q.affordable) {
    emit(base, op('failed', { error: 'quote-expired' }));
    return true;
  }
  const journal = {
    operation: q.operation,
    event: q.operation,
    mint: q.mint,
    amount: q.amount,
    phase: 'prepared' as const,
  };
  emit(base, op('swapping', { journal, withdrawQuote: q }));
  later(() => {
    if (chosen === 'withdrawFail') {
      emit(base, op('failed', { error: 'payment-failed', withdrawQuote: q }));
      return;
    }
    const pending = chosen === 'withdrawPending';
    const fee = 2;
    emit(
      {
        ...base,
        mints: base.mints.map((m) =>
          m.url === q.mint && m.unit === 'sat'
            ? {
                ...m,
                available: m.available - q.amount - (pending ? q.networkFee + q.mintFee : fee),
              }
            : m,
        ),
        activity: [
          {
            id: q.operation,
            at: Date.now(),
            direction: 'out',
            amount: q.amount,
            unit: 'sat',
            redeemed: [],
            method: 'lightning',
            ...(pending ? { status: 'pending' as const } : { fee }),
          },
          ...base.activity,
        ],
      },
      pending
        ? op('pending', { journal, retryable: true, withdrawQuote: q })
        : op('complete', { withdrawQuote: q, fee }),
    );
  });
  return true;
}
