# Local signer replacement

## Purpose

Record the protocol 28 additions for explicit confirmation of a device's signer replacement.

- `FromEngine.account.replacement {replacement: {pubkey,token} | null}` presents or clears the owning page's resolved signer proposal.
- `Action.account.replace {token,accept}` answers that proposal once, with a five-second minimum wait for acceptance.
- `Failure.code:account-replacement` ends the sign-in request while its separate confirmation is pending.
