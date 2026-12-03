# Native wallet funding and sending (protocol 27)
## Purpose
The browser Worker owns NUT-04 and NUT-11 effects. No new view or external Cashu library.
- `deposit {mint,amount}` (sat) creates a bolt11 quote at an existing trusted mint; the blinded outputs are prepared and committed before quote dispatch.
  Only a persisted, signed, exact-amount invoice is exposed. `operations[].quote` contains operation ID, mint, sat amount, invoice, expiry in ms.
  `check {operation}` uses the engine-issued ID. A watched wallet checks again at 2, 4, 8, 16, 30, 30 seconds at most.
  Closing the last lease or changing account cancels the job and future checks; reopening resumes the encrypted slot.
- `send {recipient,amount,unit:"sat",event?,comment?,maxFee?}` reads signed recipient 10019 on up to three known write relays.
  Requires a common sat mint and enough local token value. Uses complete token events for rollover, at most 16 input and output proofs.
  Verify all selected proofs and mint state; fees cannot exceed maxFee (default zero). Locked outputs use the recipient's advertised P2PK key.
  Change stays local. Signed kind 9321 is sent to up to three advertised relays, followed by 7375 change with del, kind 5 and encrypted 7376.
  `paymentEvent` identifies a completed send. No common mint, fee limit, insufficient funds and expired quote are explicit errors.
- Journal keeps original blindings, intent, quote, verified outputs and signed events. After a lost response, restore exact blinded outputs first.
  If restore is empty, a swap is dispatched only if all inputs are UNSPENT; a mint only if the stored quote remains PAID.
  After proof persistence, publish the same signed events until exact readback, never swap/mint again. No automatic new invoice after expiry.
  An interrupted quote creation can leave an undisclosed invoice at the mint; it cannot debit a user and a new quote may be requested.
- A single encrypted account slot serializes local operations. All mint and relay requests are bounded. No payment private material is exposed
  in protocol state except the invoice; recipient-locked proofs are public only as NIP-61 events. No NIP-07 money movement.
- Limits: complete-token selection fails closed on stale, duplicate, unsupported or too many proofs. No token consolidation, fee optimization,
  cross-device atomicity, unresolved-intent discard, Lightning withdrawal/melt or token export. No public mint or owner funds in tests.

New encrypted history tags record the Lightning funding method or send recipient; older rows omit them.

The Wallet tab opens receive, deposit or send inline, one at a time. It uses the same invoice handoff as the zap
sheet and one debounced six-row person lookup, closed on selection, hide or account change. The Worker still
authorizes every operation. After expiry, a mint-confirmed UNPAID quote publishes a durable, encrypted zero-value
history event before clearing the journal; PAID or ISSUED still completes, PENDING or no answer retains the journal.
Only a terminal quote with no journal may be renewed. No automatic replacement quote.

## Note-targeted Ecash
An open note zap sheet may watch the native wallet and request `nutzap-quote {recipient}`. The Worker reads
the signed recipient advertisement, verifies local proofs and checks mint/keyset state without reserving funds
or publishing events. `operations[].nutzapQuote` exposes the recipient, eligible sat balance and maximum
single-mint amount; a partial or incompatible wallet fails closed. The lookup is bounded by the existing
whole-token selection and read limits, so mixed-fee or fragmented proofs may conservatively be unavailable.
Both input fees and the active outgoing keyset fee must be zero for note sends; the Worker rechecks them
when the reader submits. A note send includes the original event ID, author and up to 4096 UTF-8 bytes of comment.
Its kind 9321 carries the note e tag and the author's p tag. `sendTarget` projects only event, recipient and
amount, including during journal recovery. The sheet remembers Ecash/Lightning choice locally; without an
eligible balance it retains the ordinary Lightning flow. No new receipt aggregation or withdrawal is introduced.
