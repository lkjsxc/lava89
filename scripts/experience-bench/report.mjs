const metrics = [
  (result) => result.cold?.first?.ms,
  (result) => result.warm?.first?.ms,
  (result) => result.reader?.signalMs,
  (result) => result.reader?.arrivalMs,
  (result) => result.reader?.cpu?.arrival?.pageTaskMs,
  (result) => result.reader?.cpu?.arrival?.workerMs,
];
const median = (values) => {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return Math.round((sorted[middle] + sorted[(sorted.length - 1) >> 1]) / 2);
};
const cell = (value) => value == null ? 'n/a' : String(value);

export function problems(result) {
  const items = [];
  for (const phase of ['cold', 'warm', 'reader']) {
    const checks = result[phase]?.correctness;
    if (!checks) { items.push(`${phase} incomplete`); continue; }
    for (const [check, ids] of Object.entries(checks)) if (ids.length) items.push(`${phase} ${check} ${ids.length}`);
  }
  if (!result.cold?.first || !result.warm?.first) items.push('startup timeout');
  if (result.cold?.correctness) {
    if (result.cold.committedIds?.length !== new Set(result.coverage.flat()).size)
      items.push('cold IDs not all committed');
    if (result.cold.eoseRoutes?.length !== result.coverage.length) items.push('cold EOSE missing');
  }
  if (result.warm?.wireEvents > 0) items.push('warm received relay events');
  if (!result.reader?.activeBefore) items.push('live subscriptions not ready');
  if (!result.reader?.anchorStable) items.push('anchor changed or unavailable');
  if (result.reader?.arrivalMs == null || result.reader?.signal == null) items.push('arrival timeout');
  if (result.reader?.replayOnNewSocket === false) items.push('no fresh replay on replacement socket');
  if (result.pageErrors.length) items.push(`${result.pageErrors.length} page errors`);
  if (result.error) items.push('harness error');
  return items;
}

export function table(report) {
  const labels = ['Cold ms', 'Warm ms', 'Signal ms', 'Visible ms', 'Page CPU ms', 'Worker CPU ms'];
  const header = '| Build | Browser | Profile | Runs | ' + labels.join(' | ') + ' | Observations |';
  const lines = ['# Browser experience benchmark', '', header,
    '| ' + Array(11).fill('---').join(' | ') + ' |'];
  for (const name of report.browsers) for (const profile of report.profiles) {
    const rows = report.builds.map(({ label }) => {
      const runs = report.results.filter((r) => r.label === label && r.browser === name && r.profile === profile);
      const values = metrics.map((metric) => median(runs.map(metric)));
      const findings = runs.flatMap(problems);
      const notes = runs.length === 0 ? 'pending' : [...new Set(findings)].join(', ') || 'pass';
      lines.push(`| ${label} | ${name} | ${profile} | ${runs.length} | ${values.map(cell).join(' | ')} | ${notes} |`);
      return values;
    });
    if (rows.length === 2) {
      const diffs = rows[1].map((value, i) => value == null || rows[0][i] == null ? null : value - rows[0][i]);
      lines.push(`| Candidate - baseline | ${name} | ${profile} | | ${diffs.map(cell).join(' | ')} | median delta |`);
    }
  }
  return lines.join('\n') + '\n';
}
