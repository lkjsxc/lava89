import { cp, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { arch, cpus, loadavg, platform, release, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { browsers, viewport } from './experience-bench/browser.mjs';
import { defaultProfiles, makeFixture, profiles } from './experience-bench/fixture.mjs';
import { problems, table } from './experience-bench/report.mjs';
import { runScenario } from './experience-bench/scenario.mjs';
import { buildIdentity } from './real-hour-browser.mjs';

const options = {
  baseline: { type: 'string', default: 'dist' }, candidate: { type: 'string' },
  'baseline-ref': { type: 'string' }, 'candidate-ref': { type: 'string' },
  out: { type: 'string', default: 'tmp/experience-bench' },
  browser: { type: 'string', multiple: true }, profile: { type: 'string', multiple: true },
  repeat: { type: 'string', default: '1' }, stamp: { type: 'string' },
  strict: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
};

async function main() {
  const { values } = parseArgs({ options });
  if (values.help) {
    console.log('node scripts/experience-bench.mjs [--baseline DIR] [--candidate DIR]\n' +
      '  [--baseline-ref REF] [--candidate-ref REF] [--out DIR] [--repeat N]\n' +
      '  [--browser chromium|firefox] [--profile PROFILE] [--stamp UNIX_SECONDS] [--strict]\n' +
      '  Profiles: ' + Object.keys(profiles).join(', '));
    return;
  }
  const selected = [...new Set(values.profile ?? defaultProfiles)];
  const headed = selected.some((name) => profiles[name]?.hiddenMs);
  const names = [...new Set(values.browser ?? (headed ? ['chromium'] : Object.keys(browsers)))];
  const repeat = Number(values.repeat);
  const now = Math.floor(Date.now() / 1000);
  const stamp = values.stamp === undefined ? now - 2 : Number(values.stamp);
  if (names.some((name) => !Object.hasOwn(browsers, name)) || selected.some((name) => !Object.hasOwn(profiles, name)))
    throw Error('Choose a documented browser and relay profile');
  if (headed && names.includes('firefox'))
    throw Error('The stale-wake and two-tabs profiles require headed Chromium');
  if (!Number.isSafeInteger(repeat) || repeat < 1 || repeat > 20 ||
      !Number.isSafeInteger(stamp) || stamp < 100 || stamp > now - 2)
    throw Error('Repeat must be 1-20 and stamp must be a recent past Unix second');
  if (values['candidate-ref'] && !values.candidate) throw Error('--candidate-ref requires --candidate');
  const scratch = await mkdtemp(join(tmpdir(), 'lava89-bench-builds-'));
  try {
    await measure(values, names, selected, repeat, stamp, scratch);
  } finally { await rm(scratch, { recursive: true, force: true }); }
}

async function measure(values, names, selected, repeat, stamp, scratch) {
  const builds = [];
  for (const label of ['baseline', 'candidate']) {
    if (!values[label]) continue;
    const directory = resolve(values[label]);
    const snapshot = join(scratch, label);
    await cp(directory, snapshot, { recursive: true });
    builds.push({ label, directory, ref: values[`${label}-ref`] ?? null, files: await buildIdentity(snapshot) });
  }
  const fixture = makeFixture(stamp);
  const report = { schema: 1, startedAt: new Date().toISOString(),
    host: { platform: platform(), release: release(), arch: arch(), node: process.version, cpu: cpus()[0]?.model },
    viewport, configuration: { repeat, profiles: Object.fromEntries(selected.map((name) => [name, profiles[name]])) },
    browsers: names, profiles: selected, builds, fixture, results: [] };
  const out = resolve(values.out);
  await mkdir(out, { recursive: true });
  const save = async () => {
    await writeFile(resolve(out, 'results.json.tmp'), JSON.stringify(report, null, 2) + '\n');
    await rename(resolve(out, 'results.json.tmp'), resolve(out, 'results.json'));
    await writeFile(resolve(out, 'summary.md'), table(report));
  };
  for (const name of names) for (const profile of selected) for (let run = 1; run <= repeat; run++) {
    const order = run % 2 ? builds : builds.toReversed();
    for (const { label } of order) {
      const result = { label, browser: name, profile, run, startedAt: new Date().toISOString(),
        loadAverage: loadavg(), pageErrors: [] };
      process.stderr.write(`${label} ${name} ${profile} run ${run}\n`);
      await runScenario({ name, dist: join(scratch, label), fixture, profile: profiles[profile] }, result);
      report.results.push(result);
      await save();
    }
  }
  report.finishedAt = new Date().toISOString();
  await save();
  console.log(table(report));
  console.log(resolve(out, 'results.json'));
  if (report.results.some(({ error }) => error) ||
    (values.strict && report.results.some((result) => problems(result).length))) process.exitCode = 1;
}

await main();
