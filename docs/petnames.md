# NIP-02 contact petnames

## Purpose

The acting account's newest verified kind 3 determines its labels. The Store
indexes one retained contact-list revision, with at most one trimmed 64-character
label per valid contact; lookups are keyed by the current event ID, never a local
alias database. An account switch does not carry labels to the next account.

A save joins the bounded list-action lookup lane (at most 64 pending edits, one
filter per account/kind, two events per relay, 20-second deadline). It waits for
EOSE on the allocated routes and verification to settle, then reads the newest
retained contact event. No successful read means no write. Only the selected
contact's fourth tag field is changed, preserving order, relay hints, trailing
fields, other tags and content. For duplicate p tags of the same contact, all
occurrences receive the same new value; empty removes that field (or blanks it
when later fields exist). Other contacts may share the same name. The replaceable
base ID is checked again after signature, before any publication, and concurrent
kind-3 signatures are serialized. A stale base is refused.

The account-scoped author projection substitutes the petname for the name and
retains the profile name separately. The profile editor receives peer labels
for a non-blocking duplicate warning. Person and mention matching accept either
label, including a followed key without metadata. The editor explicitly states
that labels are public. No additional live relay subscriptions are introduced.

NIP-02 dotted petname paths are not implemented. A later resolver should use
bounded depth, fanout, verified kind-3 data and explicit ambiguity handling.
