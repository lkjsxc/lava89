import assert from 'node:assert/strict';
import test from 'node:test';
import { scoreSessions, scoreTable } from './session-score.mjs';

test('session scores use baseline-relative medians and keep failures visible', () => {
  const baseline = [
    { metrics: { inputPaintMs: 20, anchorShiftPx: 0, completeness: 100 } },
    { metrics: { inputPaintMs: 40, anchorShiftPx: 0, completeness: 100 } },
    { metrics: { inputPaintMs: 30, anchorShiftPx: 0, completeness: 100 } },
  ];
  const candidate = [
    { metrics: { inputPaintMs: 15, anchorShiftPx: 0, completeness: 90 },
      correctnessFailures: ['Fresh row e missing'] },
    { metrics: { inputPaintMs: 25, anchorShiftPx: 0, completeness: 100 } },
    { metrics: { completeness: 80 } },
  ];
  const rows = new Map(scoreSessions(baseline, candidate).map((row) => [row.field, row]));
  assert.deepEqual(rows.get('inputPaintMs').candidate, { median: 20, measured: 2, attempted: 3 });
  assert.equal(rows.get('inputPaintMs').score, 150);
  assert.equal(rows.get('anchorShiftPx').score, 100);
  assert.equal(rows.get('completeness').score, 90);
  assert.equal(rows.get('peakRssMiB').score, null);
  assert.match(scoreTable(baseline, candidate), /Fresh row e missing/);
});

test('zero baseline reports raw regressions without dividing by zero', () => {
  const [row] = scoreSessions([{ metrics: { coldFirstMs: 0 } }], [{ metrics: { coldFirstMs: 8 } }]);
  assert.equal(row.baseline.median, 0);
  assert.equal(row.candidate.median, 8);
  assert.equal(row.score, null);
});
