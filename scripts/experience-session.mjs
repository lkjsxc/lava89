import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { cpus, loadavg, release, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { browsers, viewport } from './experience-bench/browser.mjs';
import { browsingFixture, mixedRelay } from './experience-bench/session-fixture.mjs';
import { sessionPlan } from './experience-bench/session-plan.mjs';
import { runSession } from './experience-bench/session-run.mjs';
import { scoreTable } from './experience-bench/session-score.mjs';
import { buildIdentity } from './real-hour-browser.mjs';

const options = {
  build: { type: 'string' }, ref: { type: 'string' }, label: { type: 'string' },
  browser: { type: 'string', default: 'chromium' }, 'firefox-executable': { type: 'string' },
  mode: { type: 'string', default: 'development' },
  seed: { type: 'string', default: '20261205' }, stamp: { type: 'string' }, out: { type: 'string' },
  trial: { type: 'string', default: '1' }, strict: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
};
const { values, positionals } = parseArgs({ options, allowPositionals: true });
if (values.help) {
  console.log(`Run one session:
  node scripts/experience-session.mjs --build DIR --ref REF --label baseline|candidate
    --browser chromium|firefox --mode development|full --stamp UNIX_SECONDS
    [--seed INTEGER] [--trial N] --out RECEIPT.json [--strict]
    [--firefox-executable FILE]
Score matching receipts:
  node scripts/experience-session.mjs score RECEIPT.json ...`);
} else if (positionals[0] === 'score') {
  await score(positionals.slice(1));
} else {
  if (positionals.length) throw Error('Unknown command');
  await run();
}

async function run() {
  const { build, ref, label, browser, mode, out } = values;
  const firefoxExecutable = values['firefox-executable'] && resolve(values['firefox-executable']);
  const trial = Number(values.trial);
  const stamp = Number(values.stamp);
  if (!build || !ref || !out || !['baseline', 'candidate'].includes(label) ||
    !Object.hasOwn(browsers, browser) || !Number.isSafeInteger(trial) || trial < 1 ||
    !Number.isSafeInteger(stamp) || stamp < 10000 || stamp > Math.floor(Date.now() / 1000) - 2)
    throw Error('Supply the required build, arm, browser, past fixture stamp and output');
  if (firefoxExecutable && browser !== 'firefox') throw Error('--firefox-executable requires Firefox');
  const plan = sessionPlan(mode, Number(values.seed));
  const fixture = browsingFixture(plan, stamp);
  const directory = await mkdtemp(join(tmpdir(), 'lava89-session-build-'));
  const dist = join(directory, 'dist');
  const destination = resolve(out);
  try {
    await cp(resolve(build), dist, { recursive: true });
    const result = {
      schema: 1, label, browser, trial, build: { ref, files: await buildIdentity(dist) },
      harness: {
        commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
        dirty: Boolean(execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim()),
      },
      firefoxAssets: firefoxExecutable ? await firefoxIdentity(firefoxExecutable) : null,
      host: { platform: process.platform, release: release(), cpu: cpus()[0]?.model, load: loadavg(),
        node: process.version }, viewport, plan, fixture, relayProfile: mixedRelay,
      startedAt: new Date().toISOString(), actions: [], checkpoints: [], correctnessFailures: [],
      pageErrors: [], resources: [],
    };
    await mkdir(dirname(destination), { recursive: true });
    const save = async () => {
      await writeFile(`${destination}.tmp`, JSON.stringify(result, null, 2) + '\n');
      await rename(`${destination}.tmp`, destination);
    };
    await runSession({ browser, dist, fixture, plan, firefoxExecutable }, result, save);
    result.finishedAt = new Date().toISOString();
    await save();
    if (result.error) console.error(result.error);
    console.log(destination);
    if (result.error || (values.strict && result.correctnessFailures.length)) process.exitCode = 1;
  } finally { await rm(directory, { recursive: true, force: true }); }
}

async function firefoxIdentity(executable) {
  const directory = dirname(executable);
  const identity = {};
  for (const file of ['libxul.so', 'omni.ja']) {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(join(directory, file))) hash.update(chunk);
    identity[file] = hash.digest('hex');
  }
  return identity;
}

async function score(paths) {
  if (!paths.length) throw Error('Supply at least one matched pair of session receipts');
  const runs = await Promise.all(paths.map(async (path) => JSON.parse(await readFile(path, 'utf8'))));
  const groups = new Map();
  for (const run of runs) {
    const key = `${run.browser} ${run.plan.mode}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(run);
  }
  for (const [key, group] of groups) {
    assertMatched(group);
    for (const atMs of group[0].plan.checkpointsMs) {
      const reference = samplesAt(group, 'baseline', atMs);
      const candidate = samplesAt(group, 'candidate', atMs);
      console.log(`## ${key}, ${atMs / 60000} minutes\n\n${scoreTable(reference, candidate)}`);
    }
  }
}

function samplesAt(group, label, atMs) {
  return group.filter((run) => run.label === label).map((run) => {
    const sample = run.checkpoints.find((point) => point.atMs === atMs);
    const correctnessFailures = (sample?.correctnessFailures ?? run.correctnessFailures)
      .map((failure) => `Trial ${run.trial}: ${failure}`);
    if (!sample) correctnessFailures.push(`Trial ${run.trial} did not reach checkpoint${run.error ? `: ${run.error.split('\n')[0]}` : ''}`);
    return { metrics: sample?.metrics, correctnessFailures };
  });
}

function assertMatched(group) {
  const paired = new Map();
  const builds = new Map();
  for (const run of group) {
    const identity = JSON.stringify(run.build);
    if (builds.has(run.label) && builds.get(run.label) !== identity) throw Error('Build identity changed across trials');
    builds.set(run.label, identity);
    const key = [run.trial, run.plan.seed, run.fixture.stamp].join('/');
    const pair = paired.get(key) ?? new Map();
    if (pair.has(run.label)) throw Error(`Duplicate ${run.label} trial ${key}`);
    pair.set(run.label, run);
    paired.set(key, pair);
  }
  for (const pair of paired.values()) {
    const before = pair.get('baseline'), after = pair.get('candidate');
    if (!before || !after || JSON.stringify(before.fixture) !== JSON.stringify(after.fixture) ||
      JSON.stringify(before.firefoxAssets) !== JSON.stringify(after.firefoxAssets) ||
      (before.browserVersion && after.browserVersion && before.browserVersion !== after.browserVersion))
      throw Error('Match each trial by browser version, session seed, fixture stamp and signed fixtures');
  }
}
