// Exercise the real Worker with loopback-only publications and timestamp actual Web Audio starts.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { chromium, webkit } from 'playwright-core';
import { draw, VOICES } from '../src/shared/sound-voices.ts';
import { checkReactActions } from './check-react-sound-actions.mjs';
import { controls, fixture } from './check-react-sound-fixture.mjs';

const baseline = process.env.LAVA89_REACT_BASELINE;
const evidence = process.env.LAVA89_REACT_EVIDENCE;
const starts = (page) => page.evaluate(() => window.soundStarts);
async function waitForStarts(page, count) {
  await page.waitForFunction((n) => window.soundStarts.length >= n, count);
}

function inspect(played, kind) {
  assert.equal(played.kind, kind);
  assert.equal(played.rate, 1);
  assert.equal(played.gain, 0.25);
  if (!baseline) {
    const samples = draw(VOICES[kind === 'shupo' ? 'tink' : kind], played.sampleRate);
    assert.equal(played.samples.length, samples.length);
    const delta = samples.reduce(
      (max, sample, i) => Math.max(max, Math.abs(sample - played.samples[i])),
      0,
    );
    assert.ok(delta < 1e-7, `${kind} source sample delta ${delta}`);
  }
}

async function previews(browser, name) {
  const cases =
    evidence && name === 'chromium'
      ? [
          [390, 'light'],
          [390, 'dark'],
          [1440, 'light'],
          [1440, 'dark'],
        ]
      : [[390, 'light']];
  for (const [width, theme] of cases) {
    const f = await fixture(browser, { baseline, width, theme });
    try {
      const { search, settings } = controls(f.page);
      await search('Sounds');
      const row = settings('soundPreview');
      const labels = baseline
        ? ['New post', 'Notification', 'Sent']
        : ['New post', 'Notification', 'Sent', 'Reaction', 'Repost'];
      assert.deepEqual(await row.getByRole('button').allTextContents(), labels);
      if (!baseline) {
        await settings('soundMine')
          .getByText('A soft sound once your post, reaction, repost or zap has gone out.', {
            exact: true,
          })
          .waitFor();
        for (const [i, [label, kind]] of [
          ['Reaction', 'react'],
          ['Repost', 'repost'],
        ].entries()) {
          await row.getByRole('button', { name: label, exact: true }).click();
          await waitForStarts(f.page, i + 1);
          inspect((await starts(f.page))[i], kind);
          await wait(260);
        }
      }
      if (evidence && name === 'chromium') {
        await f.page.locator('input[type=search]:visible').click();
        await f.page.locator('input[type=search]:visible').blur();
        await row.screenshot({
          path: join(evidence, `${baseline ? 'before' : 'after'}-${width}-${theme}.png`),
        });
      }
    } finally {
      await f.dispose();
    }
  }
  if (!baseline) {
    const f = await fixture(browser, { width: 390, locale: 'ja-JP' });
    try {
      const { search, settings } = controls(f.page);
      await search('サウンド');
      const row = settings('soundPreview');
      assert.deepEqual(await row.getByRole('button').allTextContents(), [
        '新着',
        '通知',
        '送信',
        'リアクション',
        'リポスト',
      ]);
      await settings('soundMine')
        .getByText('投稿・リアクション・リポスト・ザップの送信が完了したときに音を鳴らします。', {
          exact: true,
        })
        .waitFor();
    } finally {
      await f.dispose();
    }
  }
}

if (evidence) await mkdir(evidence, { recursive: true });
for (const [name, engine] of [
  ['chromium', chromium],
  ['webkit', webkit],
]) {
  const browser = await engine.launch(
    name === 'chromium'
      ? {
          executablePath: process.env.LAVA89_CHROME,
          args: ['--no-sandbox', '--disable-background-networking'],
        }
      : {},
  );
  try {
    if (!process.argv.includes('--previews-only'))
      for (const grace of [false, true])
        await checkReactActions(await fixture(browser, { baseline }), {
          name,
          grace,
          baseline,
          evidence,
          inspect,
          starts,
          waitForStarts,
        });
    await previews(browser, name);
  } finally {
    await browser.close();
  }
}
console.log('ok reaction and repost sounds');
