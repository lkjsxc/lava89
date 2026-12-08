// End-to-end app check. Serve the release with its production CSP; workers can
// reach only the loopback fixture relay. Public HTTP is blocked in all contexts.
import { chromium } from 'playwright-core';
import { createCheckInventory } from './smoke-check-inventory.mjs';
import { nip07WaitChecks } from './smoke-nip07-wait.mjs';
import { noteRetryChecks } from './smoke-note-retry.mjs';
import { smokePath } from './smoke-output.ts';
import { realReaderChecks } from './smoke-reader.mjs';
import { realSmokeChecks } from './smoke-real-checks.mjs';
import { createRealFixture } from './smoke-real-fixture.mjs';
import { mainPage } from './smoke-real-main.mjs';
import { createSmokeResults } from './smoke-real-results.mjs';
import { createScenarioRunner } from './smoke-real-scenarios.mjs';
import { runRealWishes } from './smoke-real-wishes.mjs';
import { signerScenarios } from './smoke-signers.mjs';
import { slowSignerPaging } from './smoke-slow-signer.mjs';
import { uploadScenarios } from './smoke-uploads.mjs';

const errors = [];
const shots = process.env.LKJSTR_SHOTS === '1';
const inventory = createCheckInventory(realSmokeChecks(shots));
const results = createSmokeResults(inventory);
const { check, observe, fail, writeReport, finish } = results;
const fixtures = await createRealFixture();
const {
  fixture,
  fixtureSign,
  fake,
  readerFake,
  slowSignerFake,
  retry,
  bunker,
  media,
  uploadPostFake,
  relayUrl,
  server,
  close,
} = fixtures;
let browser;
try {
  const base = await new Promise((done, fail) => {
    server.stdout.once('data', (data) => done(String(data).trim()));
    server.once('exit', (code) => fail(new Error(`server exited ${code}`)));
  });
  browser = await chromium.launch({
    executablePath:
      process.env.LAVA89_CHROME ??
      `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`,
    args: ['--no-sandbox', '--disable-background-networking', '--ignore-certificate-errors'],
  });
  // A stopped engine recovers by itself, so its console report is the only trace.
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (...args) => {
    const context = await newContext(...args);
    context.on('page', (page) => {
      page.on('console', (message) => {
        if (message.type() === 'error' && message.text().startsWith('lava89 engine stopped'))
          errors.push(message.text().slice(0, 600));
      });
      const rate = Number(process.env.LAVA89_SMOKE_CPU_THROTTLE ?? 0);
      if (rate > 1)
        void context
          .newCDPSession(page)
          .then((cdp) => cdp.send('Emulation.setCPUThrottlingRate', { rate }))
          .catch(() => {});
    });
    return context;
  };
  const { run, complete } = createScenarioRunner({ browser, errors, inventory, results });
  const shot = (p, name) => p.screenshot({ path: smokePath(`screens/${name}`) });
  const { actor, addWish } = await runRealWishes({
    browser,
    base,
    fixture,
    fixtureSign,
    fake,
    relayUrl,
    errors,
    check,
    run,
  });
  const scenario = {
    browser,
    base,
    relayUrl,
    pubkey: fixture.note.pubkey,
    sign: fixtureSign,
    errors,
    check,
    fake,
    bunker,
  };
  await run('note-retry', () =>
    noteRetryChecks({ ...scenario, relayUrl: `${relayUrl}/post-retry`, retry, shots, shot }),
  );
  await run('signers', () => signerScenarios(scenario));
  await nip07WaitChecks(scenario, run);
  await run('slow-signer', () =>
    slowSignerPaging({
      ...scenario,
      fake: slowSignerFake,
      relayUrl: `${relayUrl}/slow-signer`,
    }),
  );
  await run('uploads', () => uploadScenarios({ ...scenario, media, uploadPostFake }));
  await run('workspace', () =>
    mainPage({
      ...fixtures,
      browser,
      base,
      actor,
      addWish,
      scenario,
      errors,
      check,
      observe,
      shots,
      shot,
    }),
  );
  await run('reader', () =>
    realReaderChecks({
      browser,
      base,
      relayUrl: `${relayUrl}/reader`,
      fake: readerFake,
      fixture,
      fixtureSign,
      check,
    }),
  );
  complete();
} catch (error) {
  await fail(error);
} finally {
  try {
    await writeReport(errors, fake);
  } finally {
    try {
      await browser?.close();
    } finally {
      await close();
    }
  }
}
finish(errors);
