# Post recovery

## Purpose

Keep a keyed post recoverable across a lost connection or Worker replacement.

The page retains at most 64 actions. Keyed notes have a 60 second Worker
admission limit. Other undispatched actions have 15 seconds. A recent port can accept a press immediately. An idle port
must echo the matching heartbeat. A missed reply can be requested again
three times. Eight seconds of silence triggers a reattach.

Fallback leaders wait for Worker admission before welcoming a peer. A
replacement closes the old client and gets a fresh route identifier. A silent
SharedWorker reattach gets five seconds to answer. Tabs serialize selection of
a new name with Web Locks and share it through origin storage. The old host
closes on receiving retirement. Existing delivery locks remain exclusive.
A stopped host that cannot release one leaves the note waiting for authority.

The authenticated same-origin app port is trusted to request a draft.
A browser enqueue can disappear before a Worker sees it. Reconnection
resubmits a keyed note with its original account and draft key. The Worker
takes a Web Lock per account and key, then reads the durable outbox again.
Only absence permits a fresh signature. The live page must then confirm the
prepared slot before the original deadline. Expiry, discard and detach
revoke an outstanding wait. The lock spans signing and first
checkpoint. A stored ID redirects the page to that note.

After a grant, a replacement port can time out on the original lock before
the first checkpoint. The page retains the same account, request and draft
key, retrying the locked read with backoff capped at 15 seconds. One timer
per pending action ends on resolution or page close. Only a locked read
can confirm absence. Discard and the original deadline forbid a new grant.
A positive receipt still settles the original post.

Other actions
are never replayed after dispatch. Their outcome may be uncertain if the
old Worker resumes queued work before it sees retirement.

For a keyed extension note, the page keeps the original unsigned request and
signed response until checkpoint confirmation. It can hand that pair to the
next Worker. It rebuilds the event from the outer draft and checks the
account, kind, exact request and signature. This verifies the signed draft.
It does not attest which Worker originally requested the signature.
A committed key wins. At most one minute of status polling follows handoff.
The outbox still owns retries after a page stops waiting.

A signed draft can outlive its outbox record: the first write failed, the
record was pruned, or the browser dropped the database. Nobody is then sending
it. Home and the composer say that no relay has confirmed it and offer Retry,
Edit and Remove. The page keeps asking, since the record can turn up once its
account is loaded. The draft leaves by itself only on proof: a relay's OK saved
with it, or the post itself arriving confirmed in Home. Unsent text never
expires. Retry signs a new event, so a first copy a relay did take can appear
beside it.

A note route gets a 15 second upgrade budget. A successful socket submission
starts a new eight second acknowledgement wait, extended through thin-link
probe grace. Each route can trigger one reconnect on post-write silence.
The first publication round remains bounded by 30 seconds. The existing
background fanout after a positive OK retains its separate deadline.
Only positive relay evidence establishes delivery. Authentication waits
within the publication budget. Stale challenges get one socket refresh per
blocked demand. A temporary live closure retries from the verified cursor.

Reaction and repost readback starts seven seconds after a send timeout and
can use a read-enabled relay until the receipt expires after 30 seconds.
A failed send retires the socket and returns an unsubmitted check to the queue.
Browser sends are bounded by four MiB queued per socket.

Account boot retries an interrupted database open after 250, 1000 and
4000 milliseconds. After those attempts fail, a subsequent wake can start
another bounded sequence in the same Worker. Queued requests already
failed stay failed. Cancellation, authority checks, migration failures,
unreadable records and malformed account state still fail closed.
