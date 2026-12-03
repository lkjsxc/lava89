# Native Lightning withdrawal

## Purpose

Record the protocol 27 [wallet withdrawal](../wallet-withdraw.md) commands and projections.

- `wallet.command {type:"withdraw-quote",invoice}` returns an operation with `withdrawQuote` or a typed failure.
- `wallet.command {type:"withdraw",operation}` authorizes that exact current quote; `retry` addresses its original journal.
- `wallet.command {type:"withdraw-address",address}` returns `withdrawAddress` provider terms for a Lightning address or LNURL.
- `wallet.command {type:"withdraw-address-quote",address,amount,comment}` validates the terms and invoice before returning `withdrawQuote`.
- Withdrawal operations expose the pending journal ID, phase and final fee.
- History projects `method:"lightning"`, direction out, amount and actual fee, with pending status during settlement.
