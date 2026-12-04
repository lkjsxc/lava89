const minute = 60_000;
const durations = { development: 5 * minute, full: 60 * minute };

const visits = [
  ['read-feed', 'Read the newest notes in Global'],
  ['open-profile', 'Open a note author’s profile and return to Global'],
  ['open-thread', 'Read a note’s thread and return to Global'],
  ['read-history', 'Scroll back and keep reading as new notes arrive'],
  ['switch-view', 'Switch between two open app views'],
];

export function sessionPlan(mode, seed = 20261205) {
  const durationMs = durations[mode];
  if (!durationMs) throw Error('Choose development or full');
  if (!Number.isSafeInteger(seed)) throw Error('Session seed must be an integer');
  let state = seed >>> 0;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
  const steps = [];
  for (let block = 0; block < durationMs; block += minute) {
    const regular = visits.map((visit) => [random(), visit]).sort(([a], [b]) => a - b);
    for (const [index, [, [action, description]]] of regular.entries())
      steps.push({ atMs: block + (index + 1) * 9000 + Math.floor(random() * 1000), action, description });
  }
  for (const [fraction, action, description] of [
    [0.23, 'interrupt-relay', 'Wait for the timeline to recover after a relay drops'],
    [0.45, 'two-tabs', 'Read the same site in two browser tabs'],
    [0.63, 'return-to-tab', 'Return to a hidden reader after its old socket goes silent'],
    [(durationMs - 12000) / durationMs, 'publish', 'Sign and post a note to the fixture relays'],
  ]) {
    const atMs = Math.round(durationMs * fraction);
    const after = steps.filter((step) => Math.abs(step.atMs - atMs) < 6000);
    for (const step of after) step.atMs = atMs + 6500 + (step.atMs % 1000);
    steps.push({ atMs, action, description });
  }
  steps.sort((a, b) => a.atMs - b.atMs);
  return { mode, seed, durationMs, checkpointsMs: mode === 'full' ? [30 * minute, durationMs] : [durationMs], steps };
}
