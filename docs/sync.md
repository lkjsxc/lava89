# Private relay synchronization

## Purpose

Synchronize workspace layouts and built-in napplet shared storage as encrypted records on the account's own write relays.

A record is a NIP-78 parameterized replaceable event (kind 30078) signed by the
active account, with one `d` tag `lava89:<feature>:<scope>`. The content is
canonical JSON encrypted with `NIP-44 v2` to that same account. The author,
record identifier, timestamp and ciphertext length are public; plaintext is
not. The Worker checks the event signature, author, kind and tag before
attempting decryption. It rejects ciphertext over 32 KiB and warns once per
record per Worker lifetime when a local record exceeds that limit.

## Traffic and conflicts

- Read on account startup and after returning from more than ten minutes
  hidden. Send one finite REQ with author, kind and all registered `#d` tags
  to each selected own writer in parallel. Close each request on EOSE or
  timeout. Only completed reads supply content. A verified record before
  timeout, closure or frame limit still raises the signing floor. If it
  outranks completed answers or no read completes, retry after 5, 15 and 60
  seconds. Signer refusals require the existing explicit retry.
- Use the account's verified/cached NIP-65 outbox or explicitly configured own
  writers; deduplicate and cap at three. If no own writers are known, do not
  send. Discovery already in flight gets a bounded grace period.
- Write after 60 seconds of quiet, or best-effort on hidden/pagehide, with a
  one-minute per-record throttle even on failure. The Worker computes a
  canonical SHA-256 hash and skips unchanged content. A positive relay OK
  settles a write; other destinations are best effort. Pending edits are saved
  locally, and a pagehide interrupted by teardown can retry next session.
- The greatest `created_at` wins, with the lexically lowest event ID breaking
  a tie. A clean workspace adopts a newer record locally. Each completed
  local edit atomically replaces one account and viewport family register
  with a unique token and the full nine-space tree. Only edits write that
  register. Per-workspace caches follow a successful commit. A storage
  refusal leaves the change in memory for this session only.
- Serialize metadata reconciliation and proposal confirmation with a Web
  Lock per account and family. A newer edit token always overlays older
  metadata, even if another page wrote the edit during reconciliation.
  Record the observed base at edit time and the highest verified revision
  separately. Rebase a pending edit above the newest signed floor. Only the
  matching edit's write response can settle it. A sibling can resume a pending
  edit on storage notification. Bound workspaces take structure only from the
  coordinator; a same-account page of this device shares tab selection through
  the account cache. Suspended pages keep their account.
- A layout write goes out within ten seconds of a completed read, or reads
  first. When a read finds another device's tree, `mergeLayouts` joins both
  against their last common tree, workspace by workspace. One-sided changes are
  kept. Where both changed a tab, an edit made on this page wins; one restored
  from an earlier session wins only over older records.
  Each device keeps its own sizes. A new device keeps the account's layout and
  adds its tabs. A page joins a sibling page's edit it had not shown likewise.
- Before dispatch the Worker reports a signed proposal to its requesting port.
  The page journals this floor and confirms the matching ID. Without
  confirmation within five seconds the Worker abandons the send. Receipt of that
  message carries no relay acceptance. The Worker also tracks the floor while a
  page is absent. One positive OK settles a write locally. Two devices writing in the same seconds can still replace each other. After an
  OK is lost, a change undone elsewhere can return with the next edit.
- The Worker binds its content digest to the winning signed revision. Echoes of
  that revision and older deliveries leave the tree in place. Pages sharing
  local storage consult the current signed revision and pending layout when a
  read or write finishes. Returning to the last signed tree during a pending
  write is itself an edit. A write carries the newest revision the page observed
  so a restarted Worker can publish after it on a lagging relay. An unchanged
  acknowledgement identifies the matching signed revision. The page settles the
  sent content only when the acknowledged content matches and the revision is at
  least as recent as its known base.
- An unlocked local key or a NIP-07 extension with getPublicKey, NIP-44
  encrypt/decrypt and signEvent can sync. The Worker correlates each extension
  operation to its initiating page and validates the exact signed event before
  publication. The page uses the shared signer orchestrator at background
  priority and verifies identity around encryption/decryption. No key export.
  NIP-46, read-only, locked and absent signers do not sync.
- Sync waits for a successful initial read before publishing local changes.
  Previously applied event IDs suppress repeat decryptions after reloads.
  A refusal or signer timeout pauses extension sync for that account in the browser session until
  explicit retry, off/on opt-in, or a new session; pending work remains local. Extension
  operations have bounded deadlines and only one active job per account.
  `relaySync` defaults to true; false cancels pending sync work and disables
  further traffic, including extension calls. The Settings switch follows the
  active account's capability status; an opted-out extension is inspected for
  NIP-44 and signing support without invoking its methods. Consent denial and
  relay failures do not disable the preference. Re-enabling starts with a read.
- Account switches suspend the old coordinator before layout initialization
  and bind the new account after initialization. Cached remote snapshots and
  dirty local edits are restored per account. A different account's layout
  is not treated as a local edit. A new account without a saved record keeps
  the device layout as its clean baseline until a remote record arrives.
  Initial migration is not a publication.
  On reload, bind the remembered account locally before Worker verification
  so early layout edits are retained. Relay work still requires a ready account
  and an eligible signer.
- The engine sync client exposes a status signal with state, reason, last
  successful sync time, owning account, read/write counts and pending count,
  plus retry(). States distinguish syncing/synced, disabled, unsupported signer,
  consent denied, missing write relays and errors.

## Window manager

`lava89:wm:phone` and `lava89:wm:wide` hold separate copies of the nine
workspace layout trees. The existing 760px breakpoint selects the scope at
startup. A browser's earlier local layout keys belong to the first scope opened
following upgrade; the other scope has separate local keys. Neither record is
merged with the other. Drafts, reading position, selected workspace and other
tab state remain local. Default initialization alone is not a publication.
Split directions, ordered children, tile and tab identities, tab order and
vertical tab strips sync. Selection, focused tile and maximize/fold state stay
on this device. Shared records use the first tab as a placeholder and omit zoom.
`presentation: "local"` distinguishes them from old default-layout migrations.
Signed ratios seed children with no matching local size in the same viewport
family. Existing devices keep the sizes of matching children. Equal ratios
already recorded stay equal until a device saves a new ratio.
A resize can publish a starter ratio. Selecting alone never queues a write.
The last local edit supplies matching weights after acknowledgment even
when both device cache writes failed. Focus and tab selection stay local.
The layout record (`version: 1`) can carry an optional `napplets` array in workspace order. Each entry maps existing
napplet tab IDs to either a packaged napplet ID or a public Nostr address or event reference. Titles, napplet storage
and other view state stay out of the layout record. Each account and viewport family owns its targets, including new
local launches. In a record with a `napplets` array, an omitted target clears that identity; a record without one (an
older client, or a device that knows no target) keeps the identities this account already has. Other view fields keep
their original storage keys. The first binding on a device in each viewport family adopts targets that older clients
kept only in view storage; later accounts do not. An account with no cached layout keeps the tree on screen and its
targets until its own record applies, and never publishes those as its own, even when its read is delayed; a new
launch in that tab replaces one. Adopting an identity can start a visible tab even when the layout tree itself is
unchanged. External manifests use the existing finite lookup and retry budget. Receiving identity metadata alone does
not schedule a publication.

External links, notification clicks and shares wait for the current finite read
to settle before opening a new tab. A failed or disabled read still permits a
local launch. Each new launch creates its own instance, including when the same
link or shared text was opened before. Shared text remains local. Check:
`scripts/check-launch-new-tab.sh`.

A divider owns its starting cells through release or cancellation. A short touch
resize consumes the tap on that divider, including when release redraws it. A relay read can
close during the preview. The page reconciles the result after the release commits.
A tab move or resize release saves the layout immediately on this device.
A sibling browser tab reads the current saved tree on a storage notification,
so a queued notification cannot undo a subsequent gesture. If a divider is
held, adoption waits for release. The latest saved structure takes effect
with the weights just committed for surviving children.
The preview paints the latest pointer position at most once per frame. A
cancelled or stationary resize lets a clean workspace adopt the waiting record.
A tab grab owns its tab instance. On a clean tree a remote redraw can update its
drop targets. Release moves that instance in the current tree, even if its
source pane changed. Removing the instance cancels the grab. A dirty workspace
joins its pending tree with the one it reads. The join compares both with their
common tree, so a moved tab is never doubled and a closed one stays closed.
Presentation is restored from this device. Check: `scripts/check-wm-feel.sh`.

Repeated references to the exact same tab id in a workspace are invalid:
retain the first occurrence, preserving every distinct instance id and
unrelated workspace. A repair is eligible for one ordinary debounced write
only after a successful read; a newer clean record wins over a cached damaged
one. Repair and scheduling finish before waiting external launches resume.
Equal incoming layouts leave local layout storage unchanged. A matching digest
and confirmed revision can resolve a write as unchanged. Distinct ids of the
same kind are not proof of duplication: view parameters and drafts are local.
For those, the WM controller exposes candidate groups and explicit archival of
selected ids (see interface needs); no automatic cleanup is performed.

## Built-in napplet shared storage

One tag per named manifest in the signed release catalog is registered before
startup. The full verified kind, publisher and identifier is checked in the
record; changing an artifact hash does not change the tag. A matching d tag
from another publisher never grants access. Only shared storage participates;
instance and third-party storage stay local. See [NAP-STORAGE](interface-napplets.md#domain-policy).

Timer is retired. Its tag remains readable. If an unpublished Timer edit
conflicts with a signed record, Clock merges the two while the original edit
stays local. Scheduled writes and page hide skip Timer. Clock waits up to eight
seconds for the first read in a session. After the device lookup, the host
checks that the account and session still match and reads the current Timer
value. Only an observed value advances the account's signed revision marker.
A later Clock read can pick up a retry without importing device data again.
The old boolean account marker recorded even an empty launch. The first
read after upgrade can offer the retained account value once more because
the marker identifies no revision.
Clock's own settings stay in place. The host merges unconsumed handovers by
item ID and timestamp, with deletion winning a tie and the newer sound choice
retained.

The device import and account revision markers follow the Clock save and its
restorable sync journal. A rejected journal or an edit beyond its storage
bound leaves adoption retryable. The sync maintainer tests this by restarting
the coordinator with only successful writes in `web/tests/napplet-adoption.test.ts`.

## Adding a feature

Register a stable tag and validated snapshot/apply binding using
`createRecordSync().register()` before `bindSyncAccount()`. Signal local
mutations through the registration's change callback. All features share the
startup/resume read, debounce, opt-out and Worker-owned encryption/signing.
The registry permits at most 16 records; concurrent Worker jobs and its
in-memory ledger are bounded. The transport uses `SyncRequest`, `SyncCancel`,
`SyncResult`, and page-bound `SyncSigner` and `SyncSignerReply`. See
`engine/record-sync.ts` and `wm/sync.ts`.
