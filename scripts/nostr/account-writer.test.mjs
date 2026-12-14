import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import test from 'node:test';
import { openState } from '../nostr-enqueue.mjs';
import { initAccount } from './account.mjs';
import { Lock } from './account-store.mjs';
import { stateFixture } from './test-fixture.mjs';
import { Network, T, friend, lkjsxc, other, setup, sign } from './account-fixture.mjs';

test('a writer suspended after its send reservation keeps the account until it has sent and torn down', async t => {
  const network = new Network();
  const { run, directory, rows, time } = setup(t, network);
  network.seed(sign({ kind: 3, tags: [['p', friend]], content: '' }, T - 100000));
  let resume;
  const suspended = new Promise(resolve => (resume = resolve));
  let reserved = false;
  const send = async (url, event) => {
    reserved = true;
    await suspended;
    return network.send(url, event);
  };
  const first = run(['follow', lkjsxc], { send });
  while (!reserved) await new Promise(resolve => setImmediate(resolve));
  // The send reservation is durable before any relay saw the event.
  assert.equal(network.sent.length, 0);
  assert.equal(rows('account_attempts')[0].sent_at, T);
  // However long the writer stays suspended, nobody takes the account over.
  time.now += 3600;
  const second = openState(directory);
  t.after(() => second.close());
  await assert.rejects(run(['follow', other], {}, second), /holds this account and kind/);
  resume();
  const done = await first;
  assert.equal(done.status, 'converged');
  assert.deepEqual([...new Set(network.sent.map(sent => sent.id))], [done.id]);
  const after = await run(['follow', other], {}, second);
  assert.deepEqual([after.status, after.base], ['converged', done.id]);
});

test('the writer lock belongs to a live process, suspended or not, and is freed by the OS when it dies', async t => {
  const { db, directory } = stateFixture(t);
  initAccount(db);
  const modules = ['../nostr-enqueue.mjs', './account-store.mjs'].map(path => new URL(path, import.meta.url).href);
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    const { openState } = await import(${JSON.stringify(modules[0])});
    const { Lock } = await import(${JSON.stringify(modules[1])});
    new Lock(openState(${JSON.stringify(directory)}), 'scope', () => 1);
    console.log('locked');
    setInterval(() => {}, 1000);`], { stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => child.kill('SIGKILL'));
  await Promise.race([once(child.stdout, 'data'),
    once(child, 'exit').then(() => assert.fail('the lock holder exited early'))]);
  child.kill('SIGSTOP');
  assert.throws(() => new Lock(db, 'scope', () => T), /holds this account and kind/);
  child.kill('SIGKILL');
  await once(child, 'exit');
  const lock = new Lock(db, 'scope', () => T);
  assert.equal(lock.generation, 2);
  // Every write still checks the owner's generation inside its own transaction.
  assert.equal(lock.fenced(now => now), T);
  db.prepare('UPDATE account_owners SET generation = generation + 1 WHERE scope = ?').run('scope');
  assert.throws(() => lock.fenced(() => assert.fail('wrote without the lock')), /lost its lock/);
  lock.release();
  new Lock(db, 'scope', () => T).release();
});
