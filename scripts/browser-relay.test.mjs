import assert from 'node:assert/strict';
import test from 'node:test';
import { fakeRelay } from './browser-relay.mjs';

function connect() {
  const relay = fakeRelay();
  const frames = [];
  let receive;
  relay.route({
    onMessage(handler) { receive = handler; },
    onClose() {},
    send(message) { frames.push(JSON.parse(message)); },
  });
  const request = (...filters) => {
    receive(JSON.stringify(['REQ', 'page', ...filters]));
    assert.deepEqual(frames.pop(), ['EOSE', 'page']);
    return frames.splice(0).map(([type, sub, event]) => {
      assert.equal(type, 'EVENT');
      assert.equal(sub, 'page');
      return event.id;
    });
  };
  const close = () => receive(JSON.stringify(['CLOSE', 'page']));
  return { relay, request, frames, close };
}

const note = (id, created_at, kind = 1) => ({ id, created_at, kind, content: 'match', tags: [] });

test('initial reads select the newest page below the requested cursor', () => {
  const { relay, request } = connect();
  for (let time = 1; time <= 1000; time++) relay.add(note(String(time), time));

  const ids = (newest) => Array.from({ length: 200 }, (_, i) => String(newest - i));
  assert.deepEqual(request({ until: 912, limit: 200 }), ids(912));
  assert.deepEqual(request({ until: 499, limit: 200 }), ids(499));
  assert.deepEqual(request({ since: 998 }), ['1000', '999', '998']);
  assert.equal(relay.stored[0].id, '1');
});

test('overlapping filters count shared ids independently and deliver each id once', () => {
  const { relay, request } = connect();
  relay.add(note('c', 4));
  relay.add(note('b', 5, 2));
  relay.add(note('a', 5));
  const filters = [{ kinds: [1], limit: 1 }, { limit: 2 }];
  assert.deepEqual(request(...filters), ['a', 'b']);
  assert.deepEqual(request(...filters.reverse()), ['a', 'b']);
  assert.deepEqual(request({ kinds: [1], limit: 2 }, { kinds: [2], limit: 1 }), ['a', 'b', 'c']);
});

test('a duplicate remote search result occupies just one slot', () => {
  const { relay, request } = connect();
  relay.add(note('a', 1));
  relay.add(note('b', 2));
  relay.setRemote(note('b', 2));
  assert.deepEqual(request({ search: 'match', limit: 2 }), ['b', 'a']);
});

test('a zero initial limit still delivers live events', () => {
  const { relay, request, frames, close } = connect();
  relay.add(note('a', 1));
  assert.deepEqual(request({ limit: 0 }), []);
  const next = note('b', 2);
  relay.add(next);
  close();
  relay.add(note('c', 3));
  assert.deepEqual(frames, [['EVENT', 'page', next]]);
});
