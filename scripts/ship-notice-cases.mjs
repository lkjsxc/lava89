import assert from 'node:assert/strict';
import test from 'node:test';
import { deploys, handIn, mail, trainFixture as base } from './ship-test-support.mjs';

const note = '保存した内容を安全に保ちます';

test('a synthetic drop keeps a provider notice pending until Core accepts the route', t => {
  const f = base(t);
  const owner = 'chatgpt:alice';
  handIn(f, 'bad-focus', 'bad-focus.txt', owner, ['false']);
  const pending = f.train([note], { LAVA89_SHIP_TEST_MAIL_PENDING: owner });
  assert.equal(pending.status, 1, pending.stdout + pending.stderr);
  assert.match(pending.stdout, /awaiting_core/);
  f.train(['--automatic']);
  const [first, second] = mail(f);
  assert.deepEqual(first, second);
  const retry = f.train(['--automatic']);
  assert.equal(retry.status, 0, retry.stdout + retry.stderr);
  assert.match(retry.stdout, /^No hand-ins or unfinished publication/);
  assert.equal(mail(f).length, 2);
});

test('a refused closed-owner notice retries its fallback to lead and clears the queue on success', t => {
  const f = base(t);
  const owner = 'chatgpt:alice';
  handIn(f, 'green', 'green.txt', owner);
  const closed = { LAVA89_SHIP_TEST_MAIL_CLOSED: owner };
  const first = f.train([note], { ...closed, LAVA89_SHIP_TEST_MAIL_FAILURE: 'lead' });
  assert.equal(first.status, 1, first.stdout + first.stderr);
  assert.match(first.summary, /^SHIPPED /);
  const retry = f.train(['--automatic'], closed);
  assert.equal(retry.status, 0, retry.stdout + retry.stderr);
  const [original, fallback, ...replayed] = mail(f);
  assert.equal(original.to, owner);
  assert.equal(fallback.to, 'lead');
  assert.notEqual(fallback.id, original.id);
  assert.equal(fallback.text, `Train notice for closed owner ${owner}: ${original.text}`);
  assert.deepEqual(replayed, [original, fallback]);
  const after = f.train(['--automatic'], closed);
  assert.equal(after.status, 0, after.stdout + after.stderr);
  assert.match(after.stdout, /^No hand-ins or unfinished publication/);
  assert.equal(mail(f).length, 4);
  assert.equal(deploys(f.events()).length, 1);
});

test('a synthetic drop sends actionable mail to lead when the native owner is closed', t => {
  const f = base(t);
  handIn(f, 'bad-focus', 'bad-focus.txt', 'closed-owner', ['false']);
  const result = f.train([note], { LAVA89_SHIP_TEST_MAIL_CLOSED: 'closed-owner' });
  assert.match(result.summary, /^NOT SHIPPED: no green candidate/);
  const [owner, lead] = mail(f);
  assert.deepEqual([owner.to, lead.to], ['closed-owner', 'lead']);
  assert.equal(owner.unlessClosed, true);
  assert.equal(lead.kind, 'blocked');
  assert.match(lead.text, /focused check failed/);
});
