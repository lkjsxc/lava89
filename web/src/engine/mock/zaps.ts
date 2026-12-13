// Explicit mock fixtures. Returned invoice strings cannot be paid.
import type { FromEngine, Query, ToEngine, ZapQuote, ZapTarget } from '../protocol.ts';
import type { Core } from './engine.ts';
import { byPubkey } from './people.ts';
import { idOf } from './world.ts';
import { zapFlowEvidence } from './zap-flow.ts';
import { createMockZapReceiptBook } from './zap-receipts.ts';

const PROVIDER = 'f'.repeat(64);
export const MOCK_ZAP_EVIDENCE = { phase: 'ready' as const, unverified: 0 };
export const zapEvidenceOf = (q: Query) =>
  q.source === 'zaps' ? zapFlowEvidence(q) : MOCK_ZAP_EVIDENCE;
type Pending = { account?: string; valid?(): boolean; cancel(error?: 'signer-missing'): void };
export function createZapMock(core: Core) {
  const pending = new Map<string, Pending>();
  let fixtureDelay: number | undefined;
  let invoiceSerial = 0;
  let nutzapSerial = 0;
  const person = (target: ZapTarget) =>
    target.k === 'event'
      ? core.world.byId.get(target.id)?.by.author.pubkey
      : byPubkey(target.pubkey)?.author.pubkey;
  const receiptBook = createMockZapReceiptBook(core, person);
  const cancel = (req: string, error?: 'signer-missing'): void => {
    const entry = pending.get(req);
    pending.delete(req);
    entry?.cancel(error);
  };
  const quote = (target: ZapTarget, amount?: number): ZapQuote => {
    const pubkey = person(target);
    const error = !pubkey
      ? 'not-found'
      : amount !== undefined &&
          (!Number.isSafeInteger(amount) || amount < 1000 || amount > 9_000_000_000)
        ? 'rejected'
        : null;
    return {
      target,
      phase: error ? 'failed' : 'ready',
      error,
      recipients: pubkey
        ? [
            {
              pubkey,
              phase: error ? 'failed' : 'ready',
              error,
              amountMsat: amount ?? null,
              minMsat: 1000,
              maxMsat: 9_000_000_000,
              provider: PROVIDER,
              domain: 'fixture.invalid',
              description: 'mock payment fixture',
              address: byPubkey(pubkey)?.lud16 ?? 'zaps@fixture.invalid',
              hasLightning: true,
              commentAllowed: 60,
              author: byPubkey(pubkey)?.author,
            },
          ]
        : [],
    };
  };
  return {
    nutzap(
      event: string | undefined,
      sender: string,
      recipient: string,
      amount: number,
      comment: string,
    ) {
      const id = idOf(65000 + ++nutzapSerial);
      if (!event) return 'd'.repeat(64);
      const note = core.world.byId.get(event);
      if (!note || note.by.author.pubkey !== recipient) return id;
      core.later(350, () => {
        const at = core.now();
        receiptBook.add({
          id,
          createdAt: at,
          target: { k: 'event', id: event },
          sender: { k: 'public', pubkey: sender },
          recipient,
          amountMsat: String(amount * 1000),
          verification: 'ecash',
          recipientProfile: 'b'.repeat(64),
          providerEndpoint: 'https://fixture.invalid',
          providerObservedAt: at,
          verifiedAt: at,
          comment,
          author: core.who.list().find((a) => a.author.pubkey === sender)?.author,
        });
        note.zaps += amount;
        (note.zapSenders ??= new Set()).add(sender);
        core.changed(note.id);
      });
      return id;
    },
    setFixtureDelay(delay?: number): void {
      fixtureDelay = typeof delay === 'number' && delay > 0 && delay <= 60_000 ? delay : undefined;
    },
    handle(msg: ToEngine): boolean {
      if (msg.t === 'zap.close') {
        cancel(msg.req);
        return true;
      }
      if (msg.t === 'detach') {
        pending.clear();
        return false;
      }
      if (msg.t === 'zap.quote' || msg.t === 'zap.receipts') {
        if (pending.has(msg.req)) return true;
        if (pending.size >= 16) {
          if (msg.t === 'zap.quote')
            core.post({
              t: 'zap.quote',
              req: msg.req,
              quote: {
                target: msg.query.target,
                phase: 'failed',
                error: 'too-large',
                recipients: [],
              },
            });
          else
            core.post({
              t: 'zap.receipts',
              req: msg.req,
              page: {
                target: msg.query.target,
                phase: 'failed',
                error: 'too-large',
                coverage: 'failed',
                page: null,
              },
            });
          return true;
        }
        const entry: Pending = { cancel() {} };
        pending.set(msg.req, entry);
        if (msg.t === 'zap.quote')
          core.post({
            t: 'zap.quote',
            req: msg.req,
            quote: { target: msg.query.target, phase: 'loading', error: null, recipients: [] },
          });
        else
          core.post({
            t: 'zap.receipts',
            req: msg.req,
            page: {
              target: msg.query.target,
              phase: 'loading',
              error: null,
              coverage: 'loading',
              page: null,
            },
          });
        core.later(120, () => {
          if (pending.get(msg.req) !== entry) return;
          pending.delete(msg.req);
          if (msg.t === 'zap.quote')
            core.post({
              t: 'zap.quote',
              req: msg.req,
              quote: quote(msg.query.target, msg.query.amountMsat),
            });
          else {
            const view = receiptBook.page(msg.query);
            core.post({ t: 'zap.receipts', req: msg.req, page: view });
          }
        });
        return true;
      }
      if (msg.t !== 'act' || msg.action.a !== 'zap.invoice') return false;
      if (pending.has(msg.req)) return true;
      const action = msg.action;
      const account = core.who.list().find((a) => a.author.pubkey === action.as);
      const q = quote(action.intent.target, action.intent.amountMsat);
      if (!account || account.signer === 'none' || account.locked) {
        core.post({ t: 'result', req: msg.req, ok: false, error: { code: 'signer-missing' } });
        return true;
      }
      if (q.phase !== 'ready' || [...action.intent.comment].length > 60) {
        core.post({ t: 'result', req: msg.req, ok: false, error: { code: 'rejected' } });
        return true;
      }
      if ([...pending.values()].filter((p) => p.account).length >= 4) {
        core.post({ t: 'result', req: msg.req, ok: false, error: { code: 'too-large' } });
        return true;
      }
      const initial = {
        signer: account.signer,
        encrypted: account.encrypted,
        locked: account.locked,
      };
      const entry: Pending = {
        account: action.as,
        valid() {
          const current = core.who.list().find((a) => a.author.pubkey === action.as);
          return (
            current === account &&
            current.signer === initial.signer &&
            current.encrypted === initial.encrypted &&
            current.locked === initial.locked
          );
        },
        cancel(error) {
          core.post(
            error
              ? { t: 'result', req: msg.req, ok: false, error: { code: error } }
              : { t: 'result', req: msg.req, ok: false, cancelled: true },
          );
        },
      };
      pending.set(msg.req, entry);
      core.later(120, () => {
        if (pending.get(msg.req) !== entry) return;
        pending.delete(msg.req);
        const recipient = q.recipients[0];
        if (!recipient) return;
        const serial = ++invoiceSerial;
        const paymentHash = idOf(62000 + serial);
        const requestId = idOf(63000 + serial);
        const out: FromEngine = {
          t: 'result',
          req: msg.req,
          ok: true,
          zapIntent: {
            state: 'unpaid',
            target: action.intent.target,
            amountMsat: action.intent.amountMsat,
            invoices: [
              {
                state: 'unpaid',
                recipient: recipient.pubkey,
                provider: PROVIDER,
                target: action.intent.target,
                amountMsat: action.intent.amountMsat,
                invoice: `mock-zap-invoice:${msg.req}`,
                paymentHash,
                requestId,
                expiresAt: core.now() + 60_000,
                successAction: null,
              },
            ],
          },
        };
        core.post(out);
        if (fixtureDelay !== undefined)
          core.later(fixtureDelay, () => {
            const createdAt = core.now();
            receiptBook.add({
              id: idOf(64000 + serial),
              createdAt,
              target: action.intent.target,
              sender: { k: 'public', pubkey: action.as },
              recipient: recipient.pubkey,
              provider: PROVIDER,
              paymentHash,
              requestId,
              amountMsat: String(action.intent.amountMsat),
              verification: 'provider-authorized',
              recipientProfile: 'b'.repeat(64),
              providerEndpoint: 'https://fixture.invalid/.well-known/lnurlp/mock',
              providerObservedAt: createdAt,
              verifiedAt: createdAt,
              comment: action.intent.comment || undefined,
              author: account.author,
            });
            if (action.intent.target.k !== 'event') return;
            const note = core.world.byId.get(action.intent.target.id);
            if (!note) return;
            note.zaps += action.intent.amountMsat / 1000;
            (note.zapSenders ??= new Set()).add(action.as);
            core.changed(note.id);
          });
      });
      return true;
    },
    observe(msg: FromEngine): void {
      if (msg.t !== 'accounts') return;
      for (const [req, p] of pending) if (p.valid && !p.valid()) cancel(req, 'signer-missing');
    },
    dispose() {
      pending.clear();
    },
  };
}
