import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { draw, VOICES } from '../src/shared/sound-voices.ts';

// IEEE float WAV preserves the AudioBuffer samples exactly. The gain node is checked separately.
function writeWav(file, { sampleRate, samples }) {
  const dataBytes = samples.length * 4;
  const wav = Buffer.alloc(56 + dataBytes);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(3, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 4, 28);
  wav.writeUInt16LE(4, 32);
  wav.writeUInt16LE(32, 34);
  wav.write('fact', 36);
  wav.writeUInt32LE(4, 40);
  wav.writeUInt32LE(samples.length, 44);
  wav.write('data', 48);
  wav.writeUInt32LE(dataBytes, 52);
  samples.forEach((sample, i) => wav.writeFloatLE(sample, 56 + i * 4));
  writeFileSync(file, wav);
}

export async function checkShupo({
  name,
  page,
  settings,
  tab,
  view,
  plays,
  reset,
  waitCount,
  sleep,
  relay,
  account,
}) {
  const v = await settings(page);
  const master = v.locator('[data-entry=soundOn] input');
  assert.equal(await master.isChecked(), false);
  assert.equal(await v.locator('[data-entry=soundVolume] input').inputValue(), '25');
  assert.deepEqual(await plays(page), []);
  const capture = async (label) => {
    await waitCount(page, 1, 20000);
    // Observe through the sent cue cooldown before checking for duplicate starts.
    await sleep(2100);
    const starts = await plays(page);
    assert.equal(starts.length, 1, `${label} starts`);
    const [played] = starts;
    assert.equal(played.kind, 'shupo');
    assert.equal(played.gain, 0.25);
    assert.equal(played.rate, 1);
    const expected = draw(VOICES.tink, played.sampleRate);
    assert.equal(played.samples.length, expected.length);
    const maxDelta = expected.reduce(
      (max, sample, i) => Math.max(max, Math.abs(sample - played.samples[i])),
      0,
    );
    assert.ok(maxDelta < 1e-7, `${label} sample delta ${maxDelta}`);
    console.log(
      `${name} shupo ${label}=1 gain=${played.gain} rate=${played.sampleRate} samples=${expected.length} maxDelta=${maxDelta}`,
    );
    return played;
  };
  await v
    .locator('[data-entry=soundPreview]')
    .getByRole('button', { name: 'Sent', exact: true })
    .click();
  const preview = await capture('preview');
  await reset(page);
  await master.click();
  await page.locator('.acct.out').click();
  await view(page, 'account').locator('[data-f="extension"]').click();
  await page.locator('.acct:not(.out)').waitFor();
  await tab(page, 'compose').click();
  const composer = view(page, 'compose');
  const content = `Shupo sound fixture (${name})`;
  await composer.locator('textarea').fill(content);
  await composer.locator('button.primary').first().click();
  const send = await capture('send');
  const accepted = relay.stored.filter(
    (event) => event.kind === 1 && event.pubkey === account && event.content === content,
  );
  assert.equal(accepted.length, 1, 'the loopback relay accepted the composer note');
  console.log(`${name} loopback accepted ${accepted[0].id}`);
  const evidence = process.env.LAVA89_SHUPO_EVIDENCE;
  if (evidence && name === 'chromium') {
    writeWav(join(evidence, 'shupo-preview.wav'), preview);
    writeWav(join(evidence, 'shupo-send.wav'), send);
  }
}
