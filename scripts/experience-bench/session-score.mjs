export const metrics = [
  { field: 'coldFirstMs', label: 'Cold first useful row', unit: 'ms', lower: true },
  { field: 'warmFirstMs', label: 'Warm first useful row', unit: 'ms', lower: true },
  { field: 'inputPaintMs', label: 'Input to paint', unit: 'ms', lower: true },
  { field: 'anchorShiftPx', label: 'Absolute reader anchor shift', unit: 'px', lower: true },
  { field: 'freshnessMs', label: 'Relay offer to new-row signal', unit: 'ms', lower: true },
  { field: 'completeness', label: 'Expected distinct event IDs shown', unit: '%', lower: false },
  { field: 'cacheCompleteness', label: 'Offered event IDs in durable storage', unit: '%', lower: false },
  { field: 'duplicateRows', label: 'Duplicate displayed rows', unit: 'rows', lower: true },
  { field: 'outageRecoveryMs', label: 'Relay restored to new head', unit: 'ms', lower: true },
  { field: 'wakeRecoveryMs', label: 'Native tab return to new head', unit: 'ms', lower: true },
  { field: 'positionKept', label: 'Recovery preserved the reader', unit: '%', lower: false },
  { field: 'actionsSucceeded', label: 'Intended actions succeeded', unit: '%', lower: false },
  { field: 'published', label: 'Exact signed posts accepted', unit: '%', lower: false },
  { field: 'pageTaskMsPerSecond', label: 'Page main-thread task time', unit: 'ms/s', lower: true },
  { field: 'sustainedPageTaskMsPerSecond', label: 'Page task time during sustained arrivals', unit: 'ms/s', lower: true },
  { field: 'cpuMsPerSecond', label: 'Browser CPU time', unit: 'ms/s', lower: true },
  { field: 'peakRssMiB', label: 'Peak sampled browser RSS', unit: 'MiB', lower: true },
  { field: 'relayKiBPerSecond', label: 'Relay message payload rate', unit: 'KiB/s', lower: true },
];

export function median(values) {
  const numbers = values.filter((value) => Number.isFinite(value) && value >= 0).sort((a, b) => a - b);
  const mid = Math.floor(numbers.length / 2);
  return numbers.length ? (numbers[mid] + numbers[Math.floor((numbers.length - 1) / 2)]) / 2 : null;
}

function observe(samples, field) {
  const values = samples.map((sample) => sample.metrics?.[field])
    .filter((value) => Number.isFinite(value) && value >= 0);
  return { median: median(values), measured: values.length, attempted: samples.length };
}

export function scoreSessions(baseline, candidate) {
  return metrics.map((metric) => {
    const reference = observe(baseline, metric.field);
    const treatment = observe(candidate, metric.field);
    const before = reference.median;
    const after = treatment.median;
    let score = null;
    if (before !== null && after !== null) {
      if (before === after) score = 100;
      else if (before > 0 && (!metric.lower || after > 0))
        score = 100 * (metric.lower ? before / after : after / before);
    }
    return { ...metric, baseline: reference, candidate: treatment, score };
  });
}

const display = (value) => value === null ? 'n/a' : Number(value.toFixed(2)).toString();
const sampleCell = ({ median: value, measured, attempted }) =>
  `${display(value)} (${measured}/${attempted})`;

export function scoreTable(baseline, candidate) {
  const rows = scoreSessions(baseline, candidate);
  const lines = [
    '| Measurement | Unit | Baseline median | Candidate median | Candidate score |',
    '| --- | --- | ---: | ---: | ---: |',
  ];
  for (const row of rows)
    lines.push(`| ${row.label} | ${row.unit} | ${sampleCell(row.baseline)} | ${sampleCell(row.candidate)} | ${display(row.score)} |`);
  for (const [label, samples] of [['Baseline', baseline], ['Candidate', candidate]]) {
    const failures = samples.flatMap((sample) => sample.correctnessFailures ?? []);
    lines.push('', `**${label} correctness failures**`, '',
      ...(failures.length ? failures.map((failure) => `- ${failure}`) : ['None recorded.']));
  }
  return lines.join('\n') + '\n';
}
