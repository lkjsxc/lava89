// Evaluate the same signed witness and the actual transmitted filters in both builds.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [whole, shards] = await Promise.all(process.argv.slice(2).map(async (path) => JSON.parse(await readFile(path))));
assert.equal(shards.authorShards, true);
assert.equal(whole.authorShards, false);
assert.equal(shards.fixtureFingerprint, whole.fixtureFingerprint);
assert.equal(shards.simulationMs, whole.simulationMs);
assert.equal(shards.authors, 300);
assert.equal(shards.relayCandidates, 32);
assert.equal(shards.runs.length, 2);
assert.equal(whole.runs.length, 2);

for (let n = 0; n < shards.runs.length; n++) {
  const candidate = shards.runs[n], incumbent = whole.runs[n];
  const bounds = new Map();
  for (const { relay, selector } of candidate.followingReqFrames) {
    if (!bounds.has(relay)) bounds.set(relay, new Set());
    bounds.get(relay).add(selector.authors.length);
  }
  assert.equal(candidate.wantedNewEvents, shards.events);
  assert.equal(candidate.obtainedWantedNewEvents, shards.events);
  assert.equal(candidate.reader.observedRows, shards.events);
  assert.equal(candidate.reader.orderedExact, true);
  assert.equal(candidate.activeSubscriptionsAfterClose, 0);
  assert(candidate.peakRelaySubscriptions <= 4);
  assert(candidate.peakEnvelopeFilters <= 2);
  for (const caps of [candidate.reader.beforeFirstClientClose, candidate.reader.afterFirstClientClose])
    assert(Object.values(caps).every((active) => active <= 4));
  assert(Object.values(candidate.reader.afterFirstClientClose).some((active) => active > 0));
  assert(candidate.followingReqFrames.some((r) => r.selector.until !== undefined));
  assert(bounds.get('wss://r02.test/')?.has(140));
  assert(bounds.get('wss://r03.test/')?.has(140));
  assert(bounds.get('wss://r04.test/')?.has(30));
  assert(bounds.get('wss://r05.test/')?.has(20));
  assert([...bounds.values()].every((widths) => [...widths].every((width) => width < 301)));
  assert.notDeepEqual(
    candidate.followingReqFrames.find((r) => r.relay === 'wss://r02.test/').selector.authors,
    candidate.followingReqFrames.find((r) => r.relay === 'wss://r03.test/').selector.authors,
  );
  assert([...['wss://r00.test/', 'wss://r01.test/']].some((url) => bounds.get(url)?.has(61)));
  assert(incumbent.followingReqFrames.some(({ selector }) => selector.authors.length === 301));
  const authorEntries = (run) => run.followingReqFrames.reduce((sum, { selector }) =>
    sum + selector.authors.length, 0);
  assert(authorEntries(candidate) < authorEntries(incumbent));
}
console.log('ok Following scorecard: 32 relay candidates, 300 authors, 600 signed events');
