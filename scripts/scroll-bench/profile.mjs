// Chromium ProfileChunk samples share the renderer profile id, not necessarily its emitting thread.
export function sampledWork(trace, start, end, map) {
  if (!map) return;
  const header = trace.find(e => e.name === 'Profile' && e.pid === start.pid && e.tid === start.tid);
  if (!header) return;
  const chunks = trace.filter(e => e.name === 'ProfileChunk' && e.pid === start.pid && e.id === header.id)
    .sort((a, b) => a.ts - b.ts);
  const nodes = new Map(), samples = [];
  let clock = header.args.data.startTime;
  for (const { args: { data } } of chunks) {
    const profile = data.cpuProfile;
    for (const node of profile?.nodes ?? []) nodes.set(node.id, node);
    for (const [i, id] of (profile?.samples ?? []).entries()) {
      const delta = data.timeDeltas[i];
      clock += delta;
      if (clock >= start.ts && clock < end.ts && delta > 0) samples.push([id, delta / 1000]);
    }
  }
  const parents = new Map(), locations = new Map();
  for (const node of nodes.values()) {
    if (node.parent != null) parents.set(node.id, node.parent);
    for (const child of node.children ?? []) parents.set(child, node.id);
    const f = node.callFrame;
    if (!/\/app-[a-f0-9]+\.js$/.test(f.url)) continue;
    const p = map.findEntry(f.lineNumber, f.columnNumber);
    if (p.originalSource) locations.set(node.id, [p.originalSource.replace(/^.*\/src\//, 'src/'), p.originalLine + 1]);
  }
  const nearest = new Map(), inclusive = new Map();
  const add = (table, key, ms) => table.set(key, (table.get(key) ?? 0) + ms);
  for (const [id, ms] of samples) {
    let first;
    const files = new Set();
    for (let n = id; n != null && nodes.has(n); n = parents.get(n)) {
      const pos = locations.get(n);
      if (!pos) continue;
      first ??= pos.join(':');
      files.add(pos[0]);
    }
    add(nearest, first ?? nodes.get(id)?.callFrame.functionName ?? 'unknown', ms);
    for (const file of files) add(inclusive, file, ms);
  }
  const top = entries => Object.fromEntries([...entries].sort((a, b) => b[1] - a[1]).slice(0, 20));
  return { samples: samples.length, nearestAppOrNativeMs: top(nearest), inclusiveFileMs: top(inclusive) };
}
