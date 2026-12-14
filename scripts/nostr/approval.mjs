import { closeSync, constants, fstatSync, openSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { boundedRead, isHex, sha256, utf8 } from '../nostr-enqueue.mjs';
import { ORIGIN } from './event.mjs';
import { checkApproval } from './review.mjs';

// What authorizes an official kind-1 note. A digest only proves integrity: that the bytes are the ones it names.
// Authorization is a separate approval record bound to those exact bytes: a Claude review file for a notice, the
// staged release approval for an announcement. The signer reads and checks both itself, from the artifact or store.

const NOT_PUBLIC = new Set(['secrets', '.ssh', '.gnupg']);
const { O_DIRECTORY, O_NOFOLLOW, O_NONBLOCK, O_RDONLY } = constants;

// An approved artifact is opened one path component at a time, each relative to the descriptor of the directory
// before it (Linux /proc/self/fd) and never through a symbolic link, so swapping an ancestor for a link after a
// check cannot redirect the open. No component may be a secrets, SSH or GnuPG directory, and the final descriptor
// must be a regular file read with a bound.
export function artifactFile(path, maximum) {
  const parts = resolve(path).split(sep).filter(Boolean);
  if (!parts.length || parts.some(part => NOT_PUBLIC.has(part))) {
    throw new Error('An approved artifact must come from a reviewed public path, not a secrets directory');
  }
  let fd = openSync('/', O_RDONLY | O_DIRECTORY);
  try {
    for (const [index, part] of parts.entries()) {
      const last = index === parts.length - 1;
      let next;
      try {
        next = openSync(`/proc/self/fd/${fd}/${part}`, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | (last ? 0 : O_DIRECTORY));
      } catch (error) {
        if (error.code !== 'ELOOP' && error.code !== 'ENOTDIR') throw error;
        throw new Error('An approved artifact path must not pass through a symbolic link');
      }
      closeSync(fd);
      fd = next;
    }
    if (!fstatSync(fd).isFile()) throw new Error('Expected a bounded regular evidence file');
    return boundedRead(fd, maximum);
  } finally {
    closeSync(fd);
  }
}

// Text that looks like a private key in any supported encoding: bech32 `nsec`/`ncryptsec`, or a raw 64-digit hex
// string. Public text names events and keys with NIP-19 `note`, `nevent` or `npub` instead, so a bare 64-digit hex
// run is refused even when it is only an event ID.
export const hasKeyMaterial = text => /n(?:crypt)?sec1[0-9a-z]+/i.test(text) ||
  /(?:^|[^0-9a-f])[0-9a-f]{64}(?![0-9a-f])/i.test(text);

// Public account text: well-formed UTF-8 within its byte limit, line breaks as the only control characters and
// nothing key-like.
export const publicText = (text, limit) => typeof text === 'string' && text.isWellFormed() &&
  Buffer.byteLength(text) <= limit && !/[\p{Cc}\p{Cf}]/u.test(text.replaceAll('\n', '')) && !hasKeyMaterial(text);

// The notice bytes must match their digest. One final line break is dropped; any other surrounding whitespace is
// refused rather than trimmed away from the reviewed text.
export function noticeEdit(bytes, digest) {
  if (!isHex(digest, 64) || sha256(bytes) !== digest) throw new Error('The notice does not match its reviewed SHA-256');
  let text;
  try {
    text = utf8(bytes);
  } catch {
    throw new Error('Expected a reviewed UTF-8 notice without control characters or keys');
  }
  const content = text.endsWith('\n') ? text.slice(0, -1) : text;
  if (!content || content !== content.trim() || !publicText(content, 4096)) {
    throw new Error('Expected a reviewed UTF-8 notice without control characters or keys');
  }
  return { kind: 1, tags: [], content };
}

const evidence = value => typeof value === 'string' && value.trim() && value.length <= 512 && publicText(value, 512);

// A notice file and its review file, both read as approved artifacts. The review approves the exact bytes.
export function approvedNotice(file, reviewFile) {
  const bytes = artifactFile(file, 4096);
  const reviewBytes = artifactFile(reviewFile, 4096);
  let review;
  try {
    review = JSON.parse(utf8(reviewBytes));
  } catch {
    // Reported below.
  }
  if (review?.reviewer !== 'claude' || review.verdict !== 'approved' || !isHex(review.notice_sha256, 64) ||
      !evidence(review.evidence)) {
    throw new Error('Expected a Claude approval of the exact notice SHA-256 with its review evidence');
  }
  return noticeEdit(bytes, review.notice_sha256);
}

// The staged release announcement for `revision`, read by the signer itself from the store, inside the claim
// transaction that will bind the signed event to that row. The row must carry every effect of staging (approval
// time, members and coverage, no signed event yet), and its approval the full staged shape: the reviewed draft and
// its hash, the Claude review bound to the draft and packet SHA-256 with a NIP-89 disposition, and the packet facts
// intact and bound to the release's verified ship receipt. The text is exactly what the draft derives. A record
// that was never staged here, or any later change to it, is refused before a key is loaded.
export function stagedAnnouncement(db, revision) {
  let content;
  try {
    if (!(db instanceof DatabaseSync) || !db.isTransaction || !isHex(revision, 40)) throw new Error();
    const row = db.prepare('SELECT * FROM announcements WHERE revision = ?').get(revision);
    const receipt = db.prepare('SELECT receipt FROM releases WHERE revision = ?').get(revision)?.receipt;
    const covered = db.prepare('SELECT since FROM coverage WHERE announcement = ?').get(revision);
    const members = db.prepare('SELECT revision FROM announcement_members WHERE announcement = ? ORDER BY revision')
      .all(revision).map(member => member.revision);
    const approval = JSON.parse(row.approval);
    const draft = JSON.parse(approval.draft);
    const { sha256: digest, ...facts } = approval.facts;
    if (row.event !== null || row.event_id !== null || row.delivered_at !== null ||
        !Number.isSafeInteger(row.approved_at) || covered?.since !== null || typeof approval.draft !== 'string' ||
        row.draft_sha256 !== sha256(approval.draft) || draft.release !== revision ||
        digest !== sha256(JSON.stringify(facts)) ||
        JSON.stringify(facts.release) !== JSON.stringify(JSON.parse(receipt))) throw new Error();
    checkApproval(draft, approval.review, row.draft_sha256, approval.facts);
    if (JSON.stringify(members) !== JSON.stringify([revision, ...draft.batch].sort())) throw new Error();
    content = [draft.en, draft.ja, ORIGIN].filter(Boolean).join('\n\n');
    if (row.content !== content) throw new Error();
  } catch {
    throw new Error('Private signer refuses an announcement that is not an approved release draft staged here');
  }
  if (!publicText(content, 4096)) {
    throw new Error('Private signer refuses an announcement with control characters or keys');
  }
  return { kind: 1, tags: [['r', `https://github.com/lkjsxc/lava89/commit/${revision}`]], content };
}
