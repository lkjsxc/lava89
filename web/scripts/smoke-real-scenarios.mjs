import { readFileSync, writeFileSync } from 'node:fs';
import { smokePath } from './smoke-output.ts';

export function createScenarioRunner({ browser, errors, inventory, results }) {
  const prior = process.env.LKJSTR_SMOKE_RETRY;
  const previous = prior ? JSON.parse(readFileSync(prior, 'utf8')) : null;
  const scenarios = Object.create(null);

  return {
    async run(name, action) {
      if (scenarios[name] || (previous && !previous[name])) {
        throw new Error(`Unexpected smoke scenario: ${name}`);
      }
      if (previous?.[name].status === 'ok') {
        const checks = previous[name].checks;
        for (const check of checks) inventory.record(check);
        scenarios[name] = { status: 'ok', ran: false, checks };
        return;
      }

      const contexts = new Set(browser.contexts());
      const checkStart = results.recorded.length;
      const errorStart = errors.length;
      const failuresBefore = results.failureCount;
      const opened = () => browser.contexts().filter((context) => !contexts.has(context));
      try {
        await action();
      } catch (error) {
        await results.fail(error, opened().at(-1)?.pages().at(-1));
      } finally {
        // Failed waits can leave contexts alive. Drain them before running the next scenario.
        for (const context of opened()) await context.close();
      }
      if (errors.length !== errorStart) {
        await results.fail(
          new Error(`Page errors in ${name}: ${errors.slice(errorStart).join('\n')}`),
        );
      }
      scenarios[name] = {
        status: results.failureCount === failuresBefore ? 'ok' : 'failed',
        ran: true,
        checks: results.recorded.slice(checkStart),
      };
    },
    complete() {
      if (previous && Object.keys(previous).some((name) => !scenarios[name])) {
        throw new Error('The smoke retry did not visit every scenario');
      }
      if (Object.values(scenarios).every(({ status }) => status === 'ok')) {
        results.check('no page errors', errors.length === 0);
        results.complete();
      }
      writeFileSync(smokePath('smoke-real-scenarios.json'), JSON.stringify(scenarios, null, 2));
    },
  };
}
