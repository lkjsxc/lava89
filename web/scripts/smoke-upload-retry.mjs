import { createHash } from 'node:crypto';
import { compose } from './smoke-signer-support.mjs';

export const uploadRetryChecks = [
  'flaky upload resends the same bytes and publishes the queued note once',
  'upload honors an exposed Retry-After on a stalled 429 response',
  'removing an attachment cancels its retry pause',
  'upload exhaustion tries the next configured host exactly once',
  'Retry-After beyond the deadline advances to the next host',
  'a permanent media refusal keeps the draft and file with Retry',
  'transient discovery and polling failures keep a single accepted upload',
  'a failed processing job never resends or falls back',
];

export async function uploadRetryScenarios({ page, media, file, check, fake, configureServers }) {
  const view = page.locator(compose);
  const area = view.locator('textarea');
  const input = view.locator('input[type=file]');
  const done = view.locator('.thumb.done');
  const failed = view.locator('.thumb.failed');
  const remove = () => view.locator('.thumb button.x').click();
  const calls = () => page.evaluate(() => window.uploadPostCalls);
  const init = await calls();
  const { blossom, nip96 } = media.origins;
  const hash = createHash('sha256').update(file.buffer).digest('hex');
  const bytesMatch = (rows) =>
    rows.every(
      ({ valid, hash: got, bytes }) => valid && got === hash && bytes === file.buffer.length,
    );
  let start = media.requests.length;
  const requests = (method, path) =>
    media.requests.slice(start).filter((r) => r.method === method && r.path === path);
  const puts = () => requests('PUT', '/upload');
  const posts = () => requests('POST', '/api');
  const polls = () => requests('GET', '/processing');
  const statuses = (rows) => rows.map((r) => r.status).join(',');
  const attach = async (server) => {
    start = media.requests.length;
    await page.evaluate((server) => {
      window.uploadTarget = server;
    }, server);
    await input.setInputFiles(file);
  };
  const waitForResponse = async (rows, code) => {
    for (let n = 0; n < 160; n++) {
      if (rows().some((r) => r.status === code)) return;
      await page.waitForTimeout(25);
    }
    throw new Error(`Fixture never returned ${code}`);
  };

  const text = 'queued note after transient upload failures';
  await area.fill(text);
  const release = media.hold('blossom');
  try {
    media.plan('blossom', '/upload', { status: 503, hideCors: true }, { status: 408 });
    await attach(blossom);
    await view.getByRole('button', { name: 'Post', exact: true }).click();
    await view.locator('.cupload[data-phase=waiting]').waitFor();
  } finally {
    release();
  }
  // The old Worker falls into the existing failure state here. Fail without a 30s timeout.
  const sent = view.locator('.csend[data-phase=sent]');
  await sent.or(failed).first().waitFor({ timeout: 10_000 });
  const events = fake.published.filter((e) => e.kind === 1 && e.content.startsWith(`${text}\n`));
  const url = `${blossom}/${hash}.png`;
  const after = await calls();
  const sentOnce =
    (await sent.count()) === 1 &&
    statuses(puts()) === '503,408,201' &&
    bytesMatch(puts()) &&
    after.publish === init.publish + 1 &&
    after.sign === init.sign + 1 &&
    events.length === 1 &&
    fake.publishCount(events[0].id) === 1 &&
    events[0].content === `${text}\n${url}` &&
    events[0].tags.filter((t) => t[0] === 'imeta' && t.includes(`url ${url}`)).length === 1;
  if (!sentOnce) {
    console.error(
      `Flaky upload PUTs [${statuses(puts())}], failed thumbs ${await failed.count()}, relay notes ${events.length}`,
    );
  }
  check(uploadRetryChecks[0], sentOnce);

  media.plan('blossom', '/upload', { status: 429, retryAfter: '1', stall: true });
  await attach(blossom);
  await done.waitFor({ timeout: 10_000 });
  const [limited, retried] = puts();
  check(
    uploadRetryChecks[1],
    statuses(puts()) === '429,201' &&
      limited.closed &&
      retried.receivedAt - limited.repliedAt >= 990 &&
      bytesMatch(puts()),
  );
  await remove();

  media.plan('blossom', '/upload', { status: 429, retryAfter: '2' });
  await attach(blossom);
  await waitForResponse(puts, 429);
  await remove();
  await page.waitForTimeout(2200);
  check(uploadRetryChecks[2], statuses(puts()) === '429' && (await done.count()) === 0);

  media.plan('blossom', '/upload', ...Array.from({ length: 3 }, () => ({ status: 503 })));
  await attach(null);
  await done.waitFor({ timeout: 10_000 });
  check(
    uploadRetryChecks[3],
    statuses(puts().filter((r) => r.protocol === 'blossom')) === '503,503,503' &&
      statuses(posts()) === '201' &&
      bytesMatch(posts()) &&
      posts()[0].receivedAt >
        puts()
          .filter((r) => r.protocol === 'blossom')
          .at(-1).repliedAt,
  );
  await remove();

  // An explicit success clears the exhausted host's session verdict.
  await attach(blossom);
  await done.waitFor();
  await remove();
  media.plan('blossom', '/upload', { status: 429, retryAfter: '300' });
  await attach(null);
  await done.waitFor({ timeout: 10_000 });
  check(uploadRetryChecks[4], statuses(puts()) === '429' && statuses(posts()) === '201');
  await remove();
  await attach(blossom);
  await done.waitFor();
  await remove();

  const draft = 'keep after permanent media refusal';
  await area.fill(draft);
  media.plan('blossom', '/upload', { status: 415 });
  await attach(null);
  await failed.waitFor({ timeout: 10_000 });
  check(
    uploadRetryChecks[5],
    statuses(puts()) === '415' &&
      posts().length === 0 &&
      (await area.inputValue()) === draft &&
      (await failed.textContent()).includes(file.name) &&
      (await view
        .locator('.upfail')
        .getByRole('button', { name: 'Retry', exact: true })
        .isEnabled()),
  );
  await failed.locator('button.x').click();
  await attach(blossom);
  await done.waitFor();
  await remove();

  await configureServers(page, [nip96, blossom]);
  media.set('nip96', 'processing');
  media.plan('nip96', '/.well-known/nostr/nip96.json', { status: 503 });
  media.plan('nip96', '/processing', { status: 503 }, { status: 429, retryAfter: '1' });
  // Switch to the immediate successful processing response after the two planned failures.
  const unhold = media.hold('nip96');
  try {
    await attach(null);
    for (let n = 0; n < 160 && !posts().some((r) => r.valid); n++) await page.waitForTimeout(25);
    if (!posts().some((r) => r.valid)) throw new Error('NIP-96 upload did not reach its endpoint');
  } finally {
    media.set('nip96', 'ok');
    unhold('processing');
  }
  await done.waitFor({ timeout: 10_000 });
  check(
    uploadRetryChecks[6],
    statuses(requests('GET', '/.well-known/nostr/nip96.json')) === '503,200' &&
      statuses(posts()) === '202' &&
      statuses(polls()) === '503,429,201' &&
      bytesMatch(posts()) &&
      polls()[2].receivedAt - polls()[1].repliedAt >= 990 &&
      (await area.inputValue()) === draft &&
      (await done.count()) === 1,
  );
  await remove();

  media.set('nip96', 'processing');
  media.plan('nip96', '/processing', { status: 503 }, { status: 503 }, { status: 503 });
  await attach(null);
  await failed.waitFor({ timeout: 10_000 });
  check(
    uploadRetryChecks[7],
    statuses(posts()) === '202' &&
      statuses(polls()) === '503,503,503' &&
      puts().length === 0 &&
      (await area.inputValue()) === draft,
  );
  media.set('nip96', 'ok');
}
