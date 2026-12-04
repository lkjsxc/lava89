import { notesChecks } from './smoke-notes.ts';
import { seedLayouts } from './smoke-seed.mjs';

const mediaOrigin = 'https://media-fixture.test';

/** Keep the signed embed public-shaped while all bytes come from this loopback fixture. */
async function routeReader(context, base) {
  await context.route('**/*', (route) =>
    route.request().url().startsWith(`${base}/`) ? route.continue() : route.abort(),
  );
  await context.route(`${mediaOrigin}/*`, async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname !== '/icon-192.png' && pathname !== '/__test_audio.wav') return route.abort();
    await route.fulfill({ response: await route.fetch({ url: base + pathname }) });
  });
}

export async function realReaderChecks({
  browser,
  base,
  relayUrl,
  fake,
  fixture,
  fixtureSign,
  check,
  onReader,
  waitMs = 61_000,
}) {
  const readingNote = await fixtureSign({
    pubkey: fixture.note.pubkey,
    // Keep this fixture in signed-out Global's three-per-author slice during the arrival burst.
    created_at: Math.floor(Date.now() / 1000) + 3600,
    kind: 1,
    tags: [['content-warning', 'Reading fixture']],
    content:
      Array.from(
        { length: 30 },
        (_, i) =>
          `Paragraph ${i + 1}: a quiet page for a patient reader, with something different to say.`,
      ).join('\n\n') +
      `\nhttps://news.example/article\n${mediaOrigin}/icon-192.png\n${mediaOrigin}/__test_audio.wav`,
  });
  fake.add(readingNote);
  const noteContext = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: 'en-US',
  });
  await seedLayouts(noteContext);
  await noteContext.addInitScript(
    (url) =>
      localStorage.setItem(
        'lkjstr:relays:',
        JSON.stringify([{ url, read: true, write: true, search: true }]),
      ),
    relayUrl,
  );
  await routeReader(noteContext, base);
  const reader = await noteContext.newPage();
  onReader?.(reader);
  const before = await (await reader.request.get(`${base}/__test_preview_counts`)).json();
  await reader.goto(base);
  await reader
    .locator(`.note[data-note="${readingNote.id}"], .note[data-key="${readingNote.id}"]`)
    .waitFor();
  await reader.locator(`.note[data-note="${readingNote.id}"][data-previews]`).waitFor();
  const covered = await (await reader.request.get(`${base}/__test_preview_counts`)).json();
  check(
    'preview: one health probe per Worker start',
    covered.healthProbes === before.healthProbes + 1,
  );
  check(
    'preview: covered note sends no linked address',
    covered.previewRequests === before.previewRequests,
  );
  let arrival = 0;
  const updates = setInterval(() => {
    void fixtureSign({
      pubkey: fixture.note.pubkey,
      created_at: Math.floor(Date.now() / 1000),
      kind: 1,
      tags: [],
      content: `Live reading update ${++arrival}`,
    }).then((event) => fake.add(event));
  }, 8000);
  try {
    await notesChecks(reader, check, readingNote.id, waitMs);
  } finally {
    clearInterval(updates);
  }
  if (waitMs >= 60_000) check('reader: relay updates arrived during the minute', arrival >= 7);
  await noteContext.close();
  for (const mode of ['off', 'saver']) {
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      locale: 'en-US',
    });
    await seedLayouts(ctx);
    await ctx.addInitScript(
      ({ url, mode }) => {
        localStorage.setItem(
          'lkjstr:relays:',
          JSON.stringify([{ url, read: true, write: true, search: true }]),
        );
        localStorage.setItem('lkjstr:settings', JSON.stringify({ linkPreviews: mode !== 'off' }));
        if (mode === 'saver')
          Object.defineProperty(navigator, 'connection', {
            value: { saveData: true, effectiveType: '4g' },
          });
      },
      { url: relayUrl, mode },
    );
    await routeReader(ctx, base);
    const p = await ctx.newPage();
    const baseline = await (await p.request.get(`${base}/__test_preview_counts`)).json();
    await p.goto(base);
    const note = p.locator(`.note[data-note="${readingNote.id}"]`);
    await note.locator('.cw').click();
    await note.locator('.content').waitFor();
    await p.waitForTimeout(500);
    const after = await (await p.request.get(`${base}/__test_preview_counts`)).json();
    check(
      `preview: ${mode} draws no card and sends no address`,
      (await note.locator('.link-card').count()) === 0 &&
        after.previewRequests === baseline.previewRequests,
    );
    await ctx.close();
  }
}
