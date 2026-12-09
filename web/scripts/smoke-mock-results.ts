// Independent mock steps own their setup and teardown. A fact can be replayed
// only with the interactions leading to it; replay runs just its owning step.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { smokePath } from './smoke-output.ts';

type Step = { facts: [string, boolean][]; errors: string[]; exception: string | null };
type Report = { steps: Record<string, Step> };

export function createMockResults() {
  const steps: Record<string, Step> = {};
  const failures: string[] = [];
  let firstFailure: string | undefined;
  let checks = 0;
  let active: Step | undefined;
  const progress = smokePath('audit-mock-progress.log');
  mkdirSync(dirname(progress), { recursive: true });
  writeFileSync(progress, '');
  const plan = process.env.LKJSTR_MOCK_STEPS;
  const selected = plan
    ? new Set(
        Object.entries((JSON.parse(readFileSync(plan, 'utf8')) as Report).steps)
          .filter(
            ([, row]) => row.exception || row.errors.length || row.facts.some(([, ok]) => !ok),
          )
          .map(([name]) => name),
      )
    : undefined;
  if (selected && !selected.size) throw new Error('empty mock replay plan');

  function failure(name: string, detail = '') {
    firstFailure ??= name;
    failures.push(detail ? `${name}: ${detail}` : name);
  }

  function fact(name: string, ok: boolean, detail: unknown = '') {
    if (!active) throw new Error('mock fact outside a step');
    active.facts.push([name, Boolean(ok)]);
    checks++;
    appendFileSync(progress, `${ok ? 'ok' : 'FAIL'} ${name}\n`);
    if (!ok) failure(name, JSON.stringify(detail));
  }

  function error(message: string) {
    if (!active) throw new Error(`mock error outside a step: ${message}`);
    active.errors.push(message);
    failure(message);
  }

  async function step(name: string, run: () => Promise<void>) {
    if (selected && !selected.has(name)) return;
    if (active || Object.hasOwn(steps, name))
      throw new Error(`duplicate or nested mock step: ${name}`);
    const row: Step = { facts: [], errors: [], exception: null };
    steps[name] = row;
    active = row;
    appendFileSync(progress, `step ${name}\n`);
    try {
      await run();
    } catch (e) {
      const err = e as Error;
      // Match the actual throw site AND operation, not an arbitrary earlier fact.
      // Include callers: open() is used at many different sites in the same step.
      const frames = [...(err.stack ?? '').matchAll(/\/scripts\/([^/\s():]+:\d+:\d+)/g)]
        .slice(0, 4)
        .map((match) => match[1])
        .join(' <- ');
      const message = String(err.message ?? err).split('\n')[0] ?? '';
      row.exception = `threw at ${frames || '?'}: ${message}`;
      failure(row.exception, String(err.stack ?? err));
      appendFileSync(progress, `FAIL ${row.exception}\n`);
    } finally {
      active = undefined;
    }
  }

  function finish() {
    if (selected && [...selected].some((name) => !Object.hasOwn(steps, name)))
      throw new Error('mock replay did not execute every selected step');
    const counts = { checks, failures: failures.length };
    writeFileSync(smokePath('audit-smoke-count.json'), JSON.stringify(counts));
    writeFileSync(
      smokePath('smoke-mock-report.json'),
      JSON.stringify({ ...counts, firstFailure, steps }),
    );
    process.exitCode = failures.length ? 1 : 0;
    console.log(failures.length ? failures.join('\n') : 'ok smoke');
  }

  return { fact, error, step, finish };
}
