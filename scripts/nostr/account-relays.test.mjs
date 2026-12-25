import assert from 'node:assert/strict';
import test from 'node:test';
import { RELAYS } from './event.mjs';
import { Network, T, URLS, setup, sign } from './account-fixture.mjs';

const list = RELAYS.map(url => ['r', url]);

test('a first relay list names the relays in use and needs an empty answer from every relay', async t => {
  const network = new Network();
  const { run, stored, keyLoads } = setup(t, network);
  network.set([URLS[4]], { mode: 'down' });
  await assert.rejects(run(['relays']), /every configured relay/);
  assert.equal(keyLoads.count, 0);
  network.set([URLS[4]], { mode: 'ok' });
  const result = await run(['relays']);
  assert.equal(result.status, 'converged');
  const event = stored(result.id);
  assert.deepEqual([event.kind, event.tags, event.content], [10002, list, '']);
  assert.equal((await run(['relays'])).status, 'unchanged');
  assert.equal(keyLoads.count, 1);
  await assert.rejects(run(['relays', 'wss://elsewhere.invalid/']), /Use account show/);
});

test('an older relay list is replaced over its newest revision and keeps its other tags', async t => {
  const network = new Network();
  const { run, stored } = setup(t, network);
  const base = sign({ kind: 10002, tags: [['r', 'wss://gone.invalid/', 'read'], ['alt', 'relays']], content: '' },
    T - 100000);
  network.seed(base);
  const result = await run(['relays']);
  assert.deepEqual([result.status, result.base], ['converged', base.id]);
  assert.deepEqual(stored(result.id).tags, [...list, ['alt', 'relays']]);
});
